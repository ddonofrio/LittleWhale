# LittleWhale

LittleWhale is a platform for composing, running, and training teams of agents. It has its own engine, built on [my fork of DeepSeek Harness](https://github.com/ddonofrio/deepseek-harness)[^1], and can run tools ported from Kilo Code and Unsloth Studio.

An agent is a model plus its harness: the loop it turns in, the tools it calls, what fills its context window, and what it may touch. A 2026 position paper argues that an agent's results are governed more by its harness than by its model, and shows the same model at 45.9% and 55.4% on SWE-bench Pro under two harnesses ([Zhang et al.](https://arxiv.org/abs/2605.23950)). Yet a harness usually comes as a product, with its behavior fixed inside it and tuned for the largest models.

LittleWhale treats the harness as a value. Its engine, [Little Whale Harness](engine/README.md), runs one harness whose every behavior is an option, and a workflow connects as many differently configured harnesses as a job needs. People who are new to agents describe a goal and get a workflow; engineers tune every part of it.

To change LittleWhale, read [DEVELOPMENT.md](DEVELOPMENT.md).

## What it is

```
prompt  ->  agent  <-  tool
              |
            swarm        agents that work together: who starts, who may launch whom, what memory they share
              |
           harness       how a swarm runs: the loop, its limits, the context, permissions, safety
              |
           workflow      harnesses and people joined by arrows, with a start
              |
             run         one execution, in a folder that is the only place its agents may write
```

- **Workflows.** A canvas whose nodes are harnesses and people; each arrow says where an answer goes. A workflow that starts at a person is a conversation; one that starts at a harness runs on its own, as a batch or an evaluation does. Each harness node keeps its own configuration, so one workflow can put a small local model on the bulk of the work and a large one where judgment is needed.
- **The harness as configuration.** More than 80 features with more than 270 options ([reference](engine/docs/options.md)), in eleven groups: turns, tool calls, the model, context, the prompt, permissions, safety, files, agents, integrations, and sessions. A harness is a plain JSON definition, and an option can differ for one agent. Four presets set them all at once: LittleWhale's, tuned for small models, and three that reproduce how DeepSeek Harness, Kilo Code, and Unsloth Studio behave.
- **Tools.** More than 110 tools, one per job, in 30 families ([reference](engine/docs/tools.md)): files, a shell, Python and notebooks, web search and fetch, a browser, the desktop, search by words and by meaning over files and past conversation, images, audio, and video, MCP servers, schedules, subagents, and messages between agents. The library shows the description and parameters a model receives, and a test fails when the two differ.
- **The Workflow Wizard.** An agent that builds a workflow from a goal: it writes the prompts and tools that are missing, defines the agents and their models, groups them into swarms, sets each harness's options, and draws the workflow. It is not a special mode. It is a run of a predefined workflow on the same engine, so what it thinks and does is in a trace, like any other run's.
- **Kanban boards.** Teams of agents that work a board of tickets: you write a story, and one team decides whether it is worth doing, one designs it and breaks it into tasks, others build each task test-first, review it, test it in a browser, and document it, one team at a time, each task on its own git branch and folder. A story is merged into your repository once you approve it. Two boards come with it: Software development, and Self-Improvement, on which LittleWhale's own teams propose and build improvements to its code ([guide](docs/boards.md)).
- **What a run shows.** Every model call of every agent is in the run's trace. From it come tokens per second, time to first token, output split into thinking, messages, and tool calls, what fills each agent's context window, and the cost per run, harness, and agent. A turn's file changes are listed, shown as a diff, and can be reverted. An agent that needs an approval or has a question asks in the run's journal.

## What it is built on

LittleWhale is built by eight design maxims. Each moves a limit of small models out of the model and into the harness, so that a model is given one small thing at a time: [the maxims](docs/maxims.md), each with its sources and what speaks against it.

1. [Progressive disclosure](docs/maxims.md#progressive-disclosure): a short index first, and only the branch that is needed.
2. [Focus](docs/maxims.md#focus): the minimum of context and of instructions, for one task.
3. [Limits from construction](docs/maxims.md#limits-from-construction): an agent is kept in its job by its role and its tools, not by one more instruction.
4. [The mould of every lead](docs/maxims.md#the-mould-of-every-lead): whoever coordinates does not touch.
5. [Order from rules](docs/maxims.md#order-from-rules): work moves by events, in an order that emerges from a few rules; finish before starting.
6. [The one who asked judges](docs/maxims.md#the-one-who-asked-judges): only a ticket's creator closes it, and neither side of a review has the last word.
7. [The attention snapshot](docs/maxims.md#the-attention-snapshot): an agent that asked is called again in the context it asked from.
8. [Agent training](docs/maxims.md#agent-training): an agent is unbridled until it is trained for the model it runs on.

## Small models first

A large model recovers from its own mistakes. A small one writes a tool call as text in its own dialect, breaks the JSON, repeats the same call, announces what it will do instead of doing it, and fills its context window in a few steps. A harness for small models does that work for the model. In LittleWhale each repair is a feature that can be read, tested, and switched:

- **Tool calls.** Calls written as text are read in the dialects of Hermes, Qwen, GLM, Gemma, Llama, Mistral, DeepSeek, Kimi, MiniMax, and LFM models. Broken arguments are repaired or sent back with the reason, a breaker stops a run of malformed calls, and identical calls in a row are caught.
- **The loop.** Step limits that end in an answer, caps per tool, time limits, and nudges for a model that stalls or narrates.
- **The context.** A token budget; compaction by summary, by dropping the oldest turns, or by a checkpoint and a fresh start, chosen by where the model runs; limits and pruning for tool results; what compaction removes stays searchable.
- **The request.** Recommended sampling per model family, thinking by model size, retries, time-outs, and a wait while a provider is offline.
- **The prompt.** Short harness texts, the agent's own words last, and guidance that names only the tools the agent has.

A large model needs less of this, and the other presets run it the way the harness it knows would. What large models use well is here too: plan mode, goals, deep research, subagents, a browser, and control of the desktop.

## Three ways in

- **Describe the goal.** Open the Workflow Wizard, choose a model, and say what the workflow should do. It builds the workflow and opens it on the canvas, ready to launch or to edit.
- **Start from a preset.** Define an agent from the prompt and tool libraries, put it in a swarm, and give the swarm a harness with one of the four presets.
- **Tune every part.** Every option, for a harness or for one agent; the HTTP API behind every view ([`web/README.md`](web/README.md)); or the engine alone, which another program embeds through [`engine/index.mjs`](engine/docs/api.md): it draws nothing and stores no definition.

Models come from about forty hosted providers or from any server that speaks the OpenAI, Anthropic, or Gemini protocol, such as LM Studio or Ollama. Provider keys stay in a local gateway on the host side; no agent's process holds one.

## Where it sits

| | What it composes | The harness |
|---|---|---|
| Coding agents (Claude Code, Codex CLI, OpenCode, Kilo Code) | One agent and its subagents | The product's own |
| Meta-harnesses (Omnigent) | Whole harness products behind one API | Each product's own, with its own permissions and sandbox |
| Workflow builders (n8n, Dify, Langflow, Flowise) | Model calls, tools, and integrations | An agent node among the others |
| **LittleWhale** | Harnesses and people, by hand or by an agent | One engine, every behavior an option, with one permission model and one trace format across the workflow |

## How it is built

- **Two sides.** The host side runs in the client's process: it checks a definition, compiles it, and holds the provider keys in a local gateway that every model request passes through. The runtime side is one child process per harness node: [DeepSeek Harness](vendor/deepseek/README.md), a runtime where everything is a plugin, with LittleWhale's features mounted as plugins by one generated patch. [Architecture](engine/docs/architecture.md).
- **Tests by equivalence class.** Every option, tool, and behavior a module declares is split into classes, about 2,100 in all, and a check fails when a class has no end-to-end test. About 1,400 end-to-end tests drive the engine through its public API against a scripted model, an OpenAI-compatible server that replays a script, so they are deterministic; some 80 of them run on live small models instead. About 1,950 unit tests stand beside them. Thirteen classes need a person, such as a real desktop or Unreal Editor: [manual tests](engine/docs/manual-tests.md). [Testing](engine/docs/testing.md).
- **Documents that cannot drift.** The option and tool references are generated from the code. Tests fail when they are stale, when the [API reference](engine/docs/api.md) misses a command or an event, and when a link leads nowhere.
- **Provenance.** [Where each tool and behavior came from](engine/docs/provenance.md), with each source's license.

## Status

LittleWhale is developed and tested on macOS. Linux and Windows are untested, the OS sandbox among them. Control of the desktop works on macOS only, and its tests against a real screen are among the manual ones. DeepSeek Harness, underneath, is a developer preview upstream.

## Run it

Node.js `^24.22.3` or `>=26.13.1` and pnpm are required. Build the runtime once, then start the Web interface:

```sh
git clone https://github.com/ddonofrio/LittleWhale.git
cd LittleWhale
npm run setup
npm run start:web
```

It serves its desktops in the browser at `http://127.0.0.1:5173`. Go to **Advanced View**, add an inference provider in **My Little Whale**, then open the **Workflow Wizard**. The [user guide](docs/README.md) starts with a [quick start](docs/quick-start.md) and describes every part of the interface. How to run the tests is in [DEVELOPMENT.md](DEVELOPMENT.md#test-first).

## Repository layout

| Path | Contents |
|---|---|
| [`docs/`](docs/README.md) | The user guide: a quick start and every part of the Web interface. Go there to learn how to use LittleWhale, or to find the page a change that users see must update. |
| [`engine/`](engine/README.md) | Little Whale Harness, the engine that runs a harness: its modules, features, tool families, and tests. Go there to understand or change how a harness runs. |
| [`web/`](web/README.md) | The Web interface and its server: libraries, agents, swarms, harnesses, workflows, the Wizard, Kanban boards, and runs. Go there to change what the desktop shows or the HTTP API behind it. |
| [`tools/`](tools/README.md) | The tool library: one JSON file per tool, with the description and parameters a model receives. Go there to see or add a tool an agent can be given. |
| [`prompts/`](prompts/README.md) | The prompt library: LittleWhale's own prompts and other projects' copies. Go there to read or change what an agent or a tool tells a model. |
| [`agents/`](agents/README.md) | The predefined agents, such as the Workflow Wizard, Mini Coder, and the Kanban boards' teams. Go there to add or change an agent that comes with LittleWhale. |
| [`swarms/`](swarms/README.md) | The predefined swarms, which group those agents. Go there to add or change a swarm that comes with LittleWhale. |
| [`harnesses/`](harnesses/README.md) | The predefined harnesses, each a preset with the changes its use needs. Go there to add or change a harness that comes with LittleWhale. |
| [`workflows/`](workflows/README.md) | The predefined workflows, which put those harnesses on a canvas. Go there to add or change a workflow that comes with LittleWhale. |
| [`boards/`](boards/README.md) | The predefined Kanban boards, and the rules a board gives a project with none of its own. Go there to add or change a board that comes with LittleWhale. |
| [`trainings/`](trainings/README.md) | The predefined trainings of Agent training, such as "3D SPA creation", each a set-up a person chooses the models of and trains. Go there to add or change a training that comes with LittleWhale. |
| [`problem-sets/`](problem-sets/README.md) | The problem sets Agent training runs an agent on, and the base structure a person copies to make one. Go there to make a set by hand or to change LittleWhale's. |
| [`references/`](references/README.md) | The reference library of Agent training: LittleWhale's own yardsticks, each the matters and runs of the reference on one problem in one workflow. Go there to read or refresh what a training measures against. |
| [`experiments/perplexity-signal/`](experiments/perplexity-signal/README.md) | A research experiment that records a model's uncertainty about each token while an agent works. Go there to record a run or to read a recording; LittleWhale itself does not use it. |
| [`vendor/deepseek/`](vendor/deepseek/README.md) | DeepSeek Harness, the runtime underneath, as a self-contained pnpm workspace. Go there only to change the runtime itself, following its own instructions. |
| [`vendor/kilo/`](vendor/kilo/VENDORED.md), [`vendor/unsloth/`](vendor/unsloth/VENDORED.md) | Kilo Code's and Unsloth Studio's sources, kept for reference. Go there to check how those projects behave. |
| [`.agents/`](.agents/README.md) | The development log and the agent skills. Go there to add the log entry a change needs, or to find a skill. |
| `.claude/` | Claude Code's entry point: `skills` links to `.agents/skills`. Nothing is added here. |
| [`DEVELOPMENT.md`](DEVELOPMENT.md) | How a change and its pull request are made, and how the repository is documented. Read it before changing anything. |
| [`AGENTS.md`](AGENTS.md) | Instructions for coding agents working in this repository: the standing orders, the commit attribution, and the same index as this table. |

## Credits

Designed by Diego D'Onofrio and Codex with GPT Astra.

## License

LittleWhale is licensed under the [GNU Affero General Public License v3.0](LICENSE). Copyright (c) 2026 Diego Lucio D'Onofrio.

Vendored code keeps its original license, found in each directory under `vendor/`. [DeepSeek Harness](vendor/deepseek/README.md) and [Kilo Code](vendor/kilo/VENDORED.md) are MIT-licensed. [Unsloth Studio](vendor/unsloth/VENDORED.md) is AGPL-3.0; Unsloth's core is Apache-2.0.

[^1]: I forked [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) from release `0.2.3-alpha.2`. I kept English as the only language, translated the remaining Chinese-language content into English, and removed duplicate documentation. I also removed DeepSeek account sign-in, DeepSeek-specific platform features, and telemetry and session log uploads to DeepSeek services.
