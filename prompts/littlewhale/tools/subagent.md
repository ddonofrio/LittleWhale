---
name: subagent tool
source: tools/littlewhale/agents/subagent.json
kind: tool
used: Sent as the description of the `subagent` tool. Given to an agent of a swarm that lets agents launch subagents, while the agent is above the harness's delegation depth. The paragraph on the swarm's limit is left out when the swarm sets no limit in all. task_id appears when finished subagents may be continued; model when the caller may pick a subagent's model; background when the caller chooses how the answer comes back; output_schema when an agent it may launch has structured_output.
---

Launch another agent of your swarm as a subagent to carry out a self-contained task, and get its answer. The subagent starts with its own instructions and tools and does not see this conversation, so the prompt must say everything it needs: the goal, the files or facts involved, and what to report back. Launch a subagent for work that is separate from yours and can be described in full; do small or tightly linked steps yourself.

Your swarm limits how many subagents it launches in all; a launch past that limit is refused with the reason.

The harness appends the agents you can launch here, one per line: `- <agent>: <what it does>`.

## Parameters

- description: A short (3-5 word) label of the task, for display; left out, the first words of the prompt are shown.
- prompt: The complete, self-contained task for the subagent, with everything it needs to know.
- agent: Which agent to launch: one of those listed in this tool's description.
- name: Optional name for the subagent, unique among the agents of this run: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved. Omitted names are the agent and a number, such as coder-1.
- task_id: To continue a subagent you launched before, even one that stopped with an error: its name. A continuation reads only task_id and prompt, which says what it should do next; agent is not read, so any listed agent will do.
- model: A model id from list_subagent_models to run the subagent on instead of its agent's own model.
- background: true to return at once and receive the answer later as a message; false or omitted to wait for the answer.
- output_schema: A JSON Schema the subagent's answer must follow; it then answers through structured_output.
