# Open a swarm's defaults, and show impossible options off

- A swarm now lets its agents **message each other** by default, and an agent starts with the **most access to every memory** (Read for Dialogue, Read & Write for the others) instead of none ([`web/public/swarm.js`](../../web/public/swarm.js)). A memory a saved swarm sets to None stays so.
- **Let each agent switch its own model** and **set its own reasoning effort** showed ticked while they could not apply. They now show off and cannot be set while no agent has a second model, or while the models offer a single effort level; the form keeps what the user chose for when it applies again ([`web/public/swarms.js`](../../web/public/swarms.js)). An agent with one model never got the tool, and a test now says so.
- **Confirm** on a saved swarm offers the missing tools even when the form did not change, so a swarm whose agents lack tools can be completed without editing it.
- The user's saved **LittleWhale** swarm took the new defaults. It is user data, not part of the repository.
- [`AGENTS.md`](../../AGENTS.md) had the `web/` line of its layout inside the development log link since the swarms change; it is back in the layout.
