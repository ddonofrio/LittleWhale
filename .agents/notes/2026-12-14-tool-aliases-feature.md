# The tool-aliases engine feature: tools made to the measure of how a model calls them

Agent training may give a model a tool under the name and parameters it insists on, but the engine offered only the tool library's tools. Added the engine feature [`tool-aliases`](../../engine/features/tool-aliases/README.md), whose per-agent option `aliases` holds rules `{ name, description, parameters, calls, arguments, replaces }`: the agent is offered the alias, and a call of it runs the target tool with arguments filled from templates such as `"pages/{title}.md"`; with `replaces`, the target is left out of the agent's requests.

- `parameters` and `arguments` are texts, since a rules option holds flat fields; the feature parses them, and a rule whose text is not JSON, whose parameters are not an object schema, whose template names an undeclared parameter, or whose name an engine tool has, is refused when the node opens, one sentence per problem. `aliasProblems` gives those sentences without opening a node.
- A call runs the target through the agent's own tool executor, so the target's approvals, policies and guards apply to the mapped arguments; the target's failure is the alias's error.
- The replaced target is hidden by a gateway transform reading a request field the preset plugin sets around the agent's own requests; the target stays registered for the alias to run.
- The alias's `description` has no length bound of its own, as a tool's description has none, so an alias can carry a description as long as the tool it replaces.
- Under the program presentation an alias's call of its target fails; the README names it as a limit.
- The feature was not registered in `engine/features/index.mjs`, and `npm run docs` was not run: the wave's last module registers it with the other new levers. Its end-to-end tests load it from its folder and check their classes with a `covers` that knows it.

Tests: [`rules.test.mjs`](../../engine/features/tool-aliases/rules.test.mjs), [`feature.test.mjs`](../../engine/features/tool-aliases/feature.test.mjs), and [`e2e/aliases.e2e.mjs`](../../engine/features/tool-aliases/e2e/aliases.e2e.mjs) on the scripted model, one of them with two agents, where only the agent with the alias is offered it and loses the target.
