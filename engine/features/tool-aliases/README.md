# tool-aliases

## What it does

Makes a tool to the measure of how a model calls it. An alias is a tool an agent is offered under its own name, description and parameters; a call of it runs another tool the agent has, the target, with the target's arguments filled from templates of the alias's arguments. With `replaces`, the target is left out of what the agent is offered, so the number of tools it chooses among does not grow. A model that insists on a tool name or on parameters of its own can then be given exactly those, and the work is still done by the tool the harness runs.

## How to use it

| Option | Kind | Per agent | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|---|
| `aliases` | rules `{ name, description, parameters, calls, arguments, replaces }` | yes | none in any preset |

```js
agentOptions: {
  lead: {
    "tool-aliases": {
      aliases: [{
        name: "open_page",
        description: "Open a page of the notes by its title.",
        parameters: '{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}',
        calls: "read",
        arguments: '{"file_path":"pages/{title}.md"}',
        replaces: true,
      }],
    },
  },
}
```

- `name`: the tool the model is offered: 1 to 64 letters, digits, `-` or `_`, starting with a letter. It may not be the id of a tool of the engine's families, `run_code`, or an `mcp__` name, nor another alias's name.
- `description`: what the model reads about the alias.
- `parameters`: a text holding the alias's JSON Schema, whose `type` is `"object"`, each parameter under `properties`.
- `calls`: the target, by the id the agent is offered it under; not another alias.
- `arguments`: a text holding a JSON object of the target's argument names to templates. A template that is one placeholder, `"{title}"`, passes the call's value as it is, whatever its type; a placeholder inside a longer text, `"pages/{title}.md"`, puts the value in as text (JSON for an object or a list); a value that is not a string is passed as a constant. A placeholder names a parameter the alias declares. A target argument whose template names an argument the call left out is left out.
- `replaces`: whether the target is left out of the agent's requests.

An alias is another name for its target. Every feature that judges a call from its tool's declaration judges a call of an alias as the call of the target it makes, with the mapped arguments, and it runs, asks, is refused or is hidden as that call would be, for the same reason:

- The permission rules, with the mode's table and the risk classifier: under the automatic mode, an alias of `bash` whose template makes `ls {folder}` runs, and one whose template makes `find {folder} -delete` asks, for the reason the same call of `bash` would (`bash was judged high-risk: find pages -delete.`), and is refused when nobody is there to approve.
- The environment: an alias of `read` whose template makes a path outside the folder is refused, or asked about, as that read is (`read wants to reach …, outside the folder …`).
- The shell-command policy: an alias of `bash` making `rm -rf {path}` is refused by the blocklist before anyone is asked, and one making `rm {path}` asks with `bash wants to delete a.txt.`
- Network egress: an alias of `web_fetch` whose address is blocked is refused with the website policy's sentence, and an agent whose network is denied is offered neither `web_fetch` nor its aliases.
- Plan mode, under `restrict`: an alias of `read` runs, and an alias of `write` outside the plan folder is refused with `write was refused: in plan mode …`.

A permission rule names an alias by its target's permission, and its pattern matches what the mapped arguments name: `{ permission: "read", pattern: "pages/secret.md", action: "deny" }` refuses `open_page` with the title `secret`, and a rule whose last match denies `read` for `*` hides `open_page` with `read`. A rule whose permission names the alias by its own name (`open_page`, or `open_*`) and not its target's permission would decide none of its calls, so it is refused when the node opens: `The permission rule open_page * deny of Lead names open_page, another name for read, and decides none of its calls: … Write the rule for the permission read instead, with a pattern of what that call names.`

A call of an alias that asks is asked about once. The answer that allows it lets through the target's call it makes when that call asks the same (the same permission and what it names, or the same reason), through the approval-flow feature; a later call asks again.

A rule that does not read is refused when the node opens, with one sentence per problem, for example `The tool alias "open_page" of Lead: its parameters are not JSON (…). Write them as a JSON Schema whose type is "object".` The sentences are [`REFUSALS`](rules.mjs); [`aliasProblems(rules, { agent, toolIds })`](rules.mjs) gives them without opening a node.

Behaviors: `offered`, `runs-target`, `replaces-hidden`, `target-policy`, `judged-as-target`, `asked-once`, `target-failure`, `not-json-refused`.

## How it works

- [`rules.mjs`](rules.mjs) reads the rules (`readAliases`, `aliasesOf`, `aliasProblems`), gives what an alias declares (`declarationOf`: `{ as: { tool, arguments } }`, its target and templates), lists the replaced targets (`hiddenOf`), and takes tools out of a request body in OpenAI's shape (`tools[].function.name`) and Anthropic's (`tools[].name`) (`withoutTools`). The target's arguments are filled by [`mapArguments`](../../definition/arguments.mjs), which the features that judge a call use too.
- [`feature.mjs`](feature.mjs) reads each agent's rules with `optionsFor`, declares each alias as its target (`declareTools`, which compile gives every feature beside the families' declarations), mounts [`plugin.mjs`](plugin.mjs) in the preset of each agent that has aliases, puts the aliases on its tool surface, and adds the gateway transform `tool-aliases` when some alias replaces its target.
- The permission rules, the environment, the shell-command policy, network egress and plan mode read the declaration with [`callAsDeclared`](../../definition/arguments.mjs), from each agent's declarations that compile gives them (`declarations(agent)`, by preset): each judges an alias's call as its target's call with the mapped arguments and gives that call's reason. The call itself still goes through every other pre-execute rule, the caps, the text-call limit and repeat detection under the alias's name.
- The plugin registers each alias. A call runs the target through the agent's own tool executor (`ctx.tools.execute`, without logging it as a step's call), under the call id `<alias call id>:alias`, so the target's approvals, pre-execute policies, permission rules and guards apply to the mapped arguments as to a call of the model's. Before it does, it tells the approval-flow feature's `littlewhaleApprovals` service that the alias's call makes that call (`passOn`), so an answer that allowed the alias's call covers the same ask of the target's. The target's content is the alias's result; its failure is the alias's error, with the target's message and code; a target that ends the turn ends it, and context the target defers is deferred.
- Around each of the agent's own model requests the plugin sets the request field `toolAliases: { hide: [...] }`; the transform reads it and leaves those tools out of the body. The target stays registered, so the alias can run it.
- State: the target's content of each call in flight, by call id, until the alias's result is made.

## What it took from which project

Nothing: DeepSeek Harness, Kilo Code and Unsloth Studio have no tool aliases; their presets hold none.

## Limits

- Under the program presentation (`tool-presentation` `ptc`), the program executor accepts only calls made from inside a program, so an alias's call of its target fails.
- A replaced target is left out of the request body; under the program presentation it still appears in the program's declarations.
- Whether the target is a tool the agent has is known only when the call runs: a target it lacks gives the alias the runtime's unknown-tool error. A client's tool can be a target.
- The session records the alias's call and result; the target's call is not a step's call of its own.
- Both calls are judged: the alias's call as its target's, then the target's own call when it runs. The approval-flow feature passes the first answer on; an engine built without that feature asks a call that asks twice.
