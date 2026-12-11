# Inference providers and models

An agent runs on a model, and a model is served by an inference provider. Connect at least one provider before you build agents or start the Workflow Wizard.

## Inference providers

Open **My Little Whale** → **Providers**.

### Adding a provider

1. Click **Add Provider**. A searchable directory opens: **Custom Provider** first, then the supported providers in alphabetical order.
2. Open one. Its form asks for:
   - **Name**: how LittleWhale shows it;
   - **Base URL**: filled in for known providers;
   - **API key**;
   - **Protocol**, for a custom provider only: **OpenAI-compatible**, **Anthropic Messages**, or **Google Gemini**.
3. Click **Save provider** (the close button also saves). **Cancel** discards a new provider.

Supported providers include Anthropic, OpenAI, Google Gemini, OpenRouter, DeepSeek, Mistral, Groq, Together AI, Fireworks AI, Cerebras, xAI, Moonshot AI, MiniMax, Z.ai, Hugging Face, NVIDIA, Cloudflare, Vercel AI Gateway, and more; the directory lists them all.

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

Open **My Little Whale** → **Models**. It lists the models of every **online** provider.

- **By vendor** groups models by who made them (OpenAI, Meta, Qwen…); a model several providers serve appears once, listing each provider and the id it goes by there.
- **By provider** groups them by who serves them; a model appears under each provider, with that provider's id and price.
- Every group starts folded; click its heading to unfold it.
- The **search box** filters by group, vendor, model name, or id, and unfolds the groups with matches.

Each row shows the model's name, context window, and output limit, then whatever the provider tells about it: input types (text, image…), price per million tokens, and release date. Hover a row for the model's description. Providers differ in what they tell: OpenRouter describes models fully, a local server may give only ids, and unknown values show as "—". Models whose vendor cannot be told are under **Other**.

### Model settings (sampling)

Click a model (or press Enter on it) to open its sampling settings:

| Setting | What it does |
|---|---|
| **Temperature** | Randomness of the output; lower is more deterministic |
| **Top P** | Samples only from the most likely tokens whose probabilities add up to P |
| **Top K** | Samples only from the K most likely tokens |
| **Min P** | Drops tokens less likely than this share of the most likely one |
| **Presence penalty** | Discourages repeating tokens already used |

Each starts at its **Default**: the value [Unsloth Studio](https://github.com/unslothai/unsloth) recommends for that model, found from the model's own settings, else its family's (for example `qwen2.5-coder`), else general defaults. The window says which of the three applies.

- A changed value is highlighted.
- **Confirm** or the close button saves; only values that differ from the defaults are kept, and the model's row then says "custom sampling".
- **Reset to Default** puts the defaults back.

These settings apply wherever an agent uses the model. They are saved in `~/.littlewhale/model-settings.json`.
