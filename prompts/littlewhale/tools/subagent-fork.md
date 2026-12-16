---
name: subagent_fork tool
source: tools/littlewhale/agents/subagent-fork.json
kind: tool
used: Sent as the description of the `subagent_fork` tool. Given to an agent of a swarm that lets agents launch subagents, when the harness's subagent context is fork or caller chooses, while the agent is above the harness's delegation depth.
---

Launch a copy of yourself as a subagent that already knows this conversation's finished turns, to carry out a side task while you continue. The copy has your instructions and tools; the prompt says what it should do now and what to report back. A long conversation fills a small model's context, so prefer the subagent tool with a self-contained prompt when the task can be described in full.

Your swarm's limits on subagents apply to copies as well.

## Parameters

- description: A short (3-5 word) label of the task, for display; left out, the first words of the prompt are shown.
- prompt: What the copy should do now, and what to report back.
- name: Optional name for the subagent, unique among the agents of this run: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved.
- background: true to return at once and receive the answer later as a message; false or omitted to wait for the answer.
