# Agent forms save only what changed

- Closing an agent's form saved its fields even when nothing had changed, so a form opened before the agent changed elsewhere overwrote it: the Coder (Kilo Code) lost its prompts that way and had them restored in the user's `~/.littlewhale/agents.json`. A form closed as it opened now saves nothing ([`web/public/agents.js`](../../web/public/agents.js)).
- The Agents view reloads the agents when the page comes back to the front, so changes made elsewhere, such as a status dot turning green, show without reloading the page.
