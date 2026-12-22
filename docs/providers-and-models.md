# Inference providers and models

An agent runs on a model, and a model is served by an inference provider. Connect at least one provider before you build agents or start the Workflow Wizard.

## Inference providers

Open **My Little Whale** → **Providers**. [Mini Coder](mini-coder.md#the-provider-and-the-model) adds and uses the same providers from its chat.

### Adding a provider

1. Click **Add Provider**. A searchable directory opens: **Custom Provider** first, then the supported providers in alphabetical order.
2. Open one. Its form asks for:
   - **Name**: how LittleWhale shows it;
   - **Base URL**: filled in for known providers;
   - **API key**;
   - **Protocol**, for a custom provider only: **OpenAI-compatible**, **Anthropic Messages**, or **Google Gemini**.
3. Click **Save provider** (the close button also saves). **Cancel** discards a new provider.

Supported providers include Anthropic, OpenAI, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq, Together AI, Fireworks AI, Cerebras, xAI, Moonshot AI, MiniMax, Z.ai, Hugging Face, NVIDIA, Cloudflare, Vercel AI Gateway, and more; the directory lists them all.

Agents reach **OpenAI** on its Responses API, where a reasoning model thinks at the effort you set and calls tools in the same request. Every other OpenAI-compatible provider, and a custom one, is reached on Chat Completions, for every model it serves, a model named after another company (`<vendor>/<model>`) included.

### Local models

Any server that speaks the OpenAI, Anthropic, or Gemini protocol works as a **Custom Provider**:

| Server | Protocol | Typical base URL |
|---|---|---|
| LM Studio | OpenAI-compatible | `http://localhost:1234/v1` |
| Ollama | OpenAI-compatible | `http://localhost:11434/v1` |

A custom provider may have no key. It is online when its model listing answers.

### API keys

- Keys are stored on your machine in `~/.littlewhale/providers.json`, readable only by your user, in plain text. They never leave the server: the browser only learns whether a key is set, and agents reach providers through a local gateway, so no agent process holds a key.
- When editing a provider, leaving the key empty keeps the saved one.
- Without a saved key, LittleWhale uses the provider's environment variable, such as `OPENAI_API_KEY` or `OPENROUTER_API_KEY`, from the environment the server was started in.

### Status

Each provider is a server-rack icon with its initials:

- a **green dot** (and softly blinking lights) means **Online**: a request that needs your key succeeded. A badge in the opposite corner shows how many models it lists;
- a **gray dot** (and a darker rack) means **Offline**. Hovering says why: no key, no URL, key rejected, an HTTP error, or unreachable.

The view checks again every minute. Amazon Bedrock, Google Vertex AI, GitHub Copilot, OpenAI Codex, OpenCode, and Typesafe cannot be checked yet, so they always show offline, and hovering says so.

### Managing providers

- Open a provider to edit it; **Delete** removes it (also in its right-click menu).
- Drag providers to reorder them; **Add Provider** stays first.
- Right-click the empty view for **Sort Alphabetically** or **Sort by Online** (online first, keeping the current order within each group).

## Models

Open **My Little Whale** → **Models** to browse the models your online providers serve. Folders start closed and show how many models they contain. Click anywhere on a folder row to open or close it. With the keyboard, focus the row and press Enter or Space.

- **By vendor** gives each model maker a folder. A model served by several providers appears once. **Details** lists each provider and the model ID it uses.
- **By provider** gives each online provider with models a folder. Each model row shows its vendor, its ID at that provider, and the price the provider reports.
- **Search models** filters by folder name, vendor, model name, or ID. Matching folders open automatically. Clearing the search restores the folders you had open.

Read across a model row for its **Context** window and **Output** limit in tokens. In a narrow window, the same limits appear below the name with their labels. A dash means the provider left the limit unspecified. Input types, price per million tokens, and release date appear below the name when available. Hover over the row to read the model's description. The **Other** folder holds models whose vendor is unknown.

The status bar shows the model count and how many configured providers are online. During a search, it also shows how many distinct models match.

### Model settings (sampling)

Click a model or press Enter or Space on its row to open its settings: its sampling, and how it [reasons](#reasoning).

| Setting | What it does |
|---|---|
| **Temperature** | Randomness of the output; lower is more deterministic |
| **Top P** | Samples only from the most likely tokens whose probabilities add up to P |
| **Top K** | Samples only from the K most likely tokens |
| **Min P** | Drops tokens less likely than this share of the most likely one |
| **Presence penalty** | Discourages repeating tokens already used |

Each starts at its **Default**: the value [Unsloth Studio](https://github.com/unslothai/unsloth) recommends for that model, found from the model's own settings, else its family's (for example `qwen2.5-coder`). The window says which applies.

A setting with no recommendation has no default. Its field starts empty, shows "Provider's own", and says "No default: the provider's own" beside it: while it is empty, the provider's own value applies. For a model with no recommendation at all, the window says "There is no recommendation for this model; an empty field leaves the provider's own value."

- A changed value is highlighted.
- **Confirm** or the close button saves. A value that differs from its default is kept; a value you type in a field with no default is kept as you typed it, whatever it is. Clear the field to take it away. The model's row then says "custom settings".
- **Reset to Default** puts the defaults back, empties the fields with none, and sets **Reasoning** back to **As LittleWhale knows it**.

These settings apply wherever an agent uses the model: requests carry the defaults and the values you saved, and nothing else. On OpenAI, whose Responses API takes only a temperature and a top P, the other settings are not sent, and a notice says so. They are saved in `~/.littlewhale/model-settings.json`.

#### Reasoning

LittleWhale knows which models reason, and at which effort levels, from its own tables. The tables lag behind new models: a model they do not know takes no effort, so none is offered or sent. The last row of the window, **Reasoning**, says what LittleWhale knows of the model beside it ("Known: Off, Low, Medium, High", "Known: always on", "Known: thinking on or off", or "No reasoning known"; at each provider, when the providers that serve the model differ), and lets you say what the tables cannot know:

| Choice | What it does |
|---|---|
| **As LittleWhale knows it** | The default: the tables decide |
| **Takes an effort: Off, Low, Medium, High** | The model takes a reasoning effort: Off, Low, Medium, or High. It has no level of its own, so the provider's own applies until you choose one |
| **Does not reason** | No effort is offered or sent |

What you declare replaces the tables everywhere the model is used: the effort an [agent](agents.md#reasoning-effort) or a swarm offers for it, an [Agent training](agent-training.md) run with reasoning on, and the request, on Chat Completions and on OpenAI's Responses API alike. A changed choice is highlighted, and the model's row says "custom settings".
