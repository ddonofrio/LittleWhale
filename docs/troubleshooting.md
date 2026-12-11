# Troubleshooting

## The server does not start

- Check the Node.js version: `node --version` must be `^24.22.3` or `>=26.13.1`.
- The port may be taken. Start on another one: `PORT=5174 npm run start:web`.

## Tools show an unknown status, or the harness form shows no options

The engine could not start, usually because DeepSeek Harness has not been built. Build it once, then restart the server:

```sh
cd vendor/deepseek
pnpm install
pnpm run build:artifacts
```

The Tools view keeps showing the reason until the server restarts.

## A provider stays offline

Hover its icon to see why:

| Reason | What to do |
|---|---|
| No key | Open the provider and enter its API key, or set its environment variable (such as `OPENAI_API_KEY`) before starting the server |
| No URL | Enter the base URL |
| Key rejected | The provider refused the key: check it, and that the account is active |
| HTTP error | The provider answered with an error; check the base URL and the provider's status |
| Unreachable | The address cannot be reached: check the URL, your network, or that the local server (LM Studio, Ollama) is running |
| Cannot be checked | Amazon Bedrock, Google Vertex AI, GitHub Copilot, OpenAI Codex, OpenCode, and Typesafe always show offline for now |

For a local server, the base URL usually ends in `/v1` (`http://localhost:1234/v1` for LM Studio, `http://localhost:11434/v1` for Ollama). The view checks again every minute.

## A model is missing from a selector

Only models of **online** providers are offered. Check the provider in Providers, then the Models view.

## The Workflow Wizard refuses a model

The wizard needs a context window of at least 100,000 tokens and tool calling. Choose a model that has both, or load a local model with a larger context length. When the provider's answer could not be confirmed, click **Check Again**.

## A harness does not appear in the workflow palette

Only ready harnesses (green dot) appear: the harness must run at least one swarm. Open it in Harnesses and add a swarm.

## A workflow cannot be launched

It needs at least one harness and a start. Open it, add a harness, and check that one node carries the green **Start** tab.

## A harness cannot start in a run

The journal lists every problem, for example an agent without a model, a provider without a key, or an option the engine refuses. Fix the item named and send a new message, or **Restart** the run.

## A tool is "left out" in a run

The journal says why. Common causes:

- the tool needs a model for another job (embeddings, images, speech…) that the harness does not set: add it under the harness's [models for other jobs](harnesses.md#models-for-other-jobs);
- the tool needs a program that is not installed, or another platform (desktop control works on macOS only);
- the tool is offered only when a harness option turns its feature on;
- the engine does not run that tool yet (see its window in [Tools](libraries.md#tools)).

## An agent keeps asking for approval

The harness's permissions decide what is asked. Answer **Always allow** with a longer scope, change the agent's permission mode from **While it runs** in the run's properties, or change the **Permission mode** and **Permission rules** options of the harness. Writes outside the run's environment folder are refused or asked about in every mode: point the environment at the right folder instead.

## A small model loops, stalls, or writes tool calls as text

Use the **LittleWhale** preset, which repairs text tool calls and broken arguments, catches repeated calls, and nudges a stalled model. Then consider:

- fewer tools per agent, and shorter prompts;
- a lower **Step limit**;
- a second, larger model as fallback in the agent's models;
- the model's recommended sampling (Models → click the model).

## An agent forgets earlier instructions

Its context was compacted. Look at its context in the run's properties (how many times it compacted and how). Consider **Instruction pins**, which keep your latest standing instructions in view after compaction, a different **Compaction strategy**, **Conversation archive**, which keeps what was removed searchable, or a model with a larger context window.

## Everything is in a bad state

Right-click **My Little Whale** → **Reset to Factory Defaults** deletes everything you created, keeping your providers unless you tick **Delete providers also**. See [Data and settings on disk](data.md).

## Reporting a problem

Include the run's log folder (`~/.littlewhale/logs/<log group>/<run id>/`) when you report a problem; remove anything private from it first.
