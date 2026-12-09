# Build workflows from harnesses, with a start

- A workflow's nodes are now harnesses and the user, not swarms ([`web/public/workflow.js`](../../web/public/workflow.js), [`web/public/workflows.js`](../../web/public/workflows.js)): each harness has its own configuration, and the workflow only says where it starts and where each node's output goes. The palette lists the ready harnesses, those that run at least one swarm.
- Every workflow with nodes has one start, a harness or the user (`startId`). The first node placed is the start; **Set as Start** moves it, and removing the start passes it to the first node left. [`web/README.md`](../../web/README.md#workflows) describes the canvas.
- The server leaves out the nodes of deleted harnesses, and the swarm nodes of workflows saved by the first draft ([Add workflows](2026-12-09-workflows.md)).
