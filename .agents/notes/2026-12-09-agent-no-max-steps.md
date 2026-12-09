# Remove Max steps from agents

- Agents lost their **Max steps** field: how many model calls a request may take is the harness's to decide, not the agent's. The form ([`web/public/agents.js`](../../web/public/agents.js)), the server ([`web/server.mjs`](../../web/server.mjs)), and [`web/README.md`](../../web/README.md) dropped it; a stored `maxSteps` is ignored and dropped on the next save.
- The **Coder (Kilo Code)** agent in the user's `~/.littlewhale/agents.json` had its `maxSteps` removed.
