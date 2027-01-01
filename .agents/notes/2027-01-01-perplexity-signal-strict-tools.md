# The recorder of the token-uncertainty experiment can declare the tools as strict

The recording proxy of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) gained `--strict`, which the launcher passes on. With it every function of a request's `tools` goes to the server as `strict: true`.

In 152 of the 249 recorded runs the lead's first call names `mini-builder`, the code of a subagent, where the tool is `subagent`. LittleWhale declares its tools with a name, a description and parameters, and no `strict`, and LWIE applies a grammar to a call only when a function of the request is strict. The option lets a batch be recorded with that grammar in force without a change to LittleWhale: the model can then write only a declared name, and the values of the token it is held to are recorded like any other.

LWIE's grammar was tried on the tools that the lead, the builder, the checker and the planner of Mini Coder declare, taken from a dry run: it accepts all of them as strict. The scout's tools were not in that run.

Whether LittleWhale itself should declare tools as strict for a provider that holds them is a separate change, to be judged on what such a batch shows.
