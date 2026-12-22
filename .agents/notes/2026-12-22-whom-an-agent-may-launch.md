# An agent says whom it may launch

A swarm said which agents can be launched, for all its agents alike. Once every agent of Mini Coder could launch ([before](2026-12-22-mini-coder-two-levels.md)), a Mini Scout, which changes nothing, could have a Mini Builder change files in its name. The maintainer decided that each launches what it can do itself, and the lead whatever it wants.

- **`launches`**, a field of an agent, in the [definition](../../engine/definition/README.md) and in the saved item: the agents it may launch, of those its swarm lets be launched. Left out, any of them, as before. One rule reads it (`launchIds` in [agent-definition](../../engine/features/agent-definition/rules.mjs)): the launch tool's list, the admission of a launch, and what an agent is told of the commands of those it launches all go by it. An agent left with nobody is not offered the tool.
- **The refusal** of a launch names the agents the caller may launch, instead of saying only that the swarm does not let that one be launched. This holds for every harness.
- **The agent's form** has **Agents it may launch**, under its tools: the agents its swarms let be launched, to tick. All ticked is stored as nothing, so an agent added to the swarm later is included. A copy of an agent takes the original's place in its own list.
- **Mini Coder's tree:** the lead launches the three; Mini Builder a Mini Builder or a Mini Scout; Mini Scout a Mini Scout; Mini Checker a Mini Checker. Mini Scout's line on work that takes a command is again what it was, since no agent it launches can run one.
- The help of the harness's **Running-at-once limit applies to** says what each of its values counts.

A version of a training keeps an agent's list as it is; the adjuster cannot change it yet.
