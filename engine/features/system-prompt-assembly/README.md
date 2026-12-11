# system-prompt-assembly

## What it does

Puts each agent's system prompt together: the harness identity it opens with, the agent's own prompt (or a fallback when it has none), Unsloth Studio's prompt variables, and the order of every section the other prompt features add. It also holds `promptStyle`, the project whose wording all of LittleWhale's prompt features use for an agent.

- **Agent prompt.** The agent's prompt reaches the model trimmed and byte for byte, `{{…}}` included: the baseline's zero-width space is gone.
- **Identity.** None (the default for small models), DeepSeek Harness's sentence, or Kilo Code's `soul.txt`.
- **Fallback.** An agent with an empty prompt is told its name, DeepSeek Harness's persona naming its model, or Kilo Code's per-model prompt.
- **Order.** The sections fall into slots (date, identity, environment, instructions, tool guidance, agent prompt, skills, memory, the tail of DeepSeek Harness's own sections), ordered as the chosen project orders them.
- **Stable.** The system message changes only when a section's text changes; DeepSeek Harness then sends that one section again, after the history, so the provider's cache of the prefix holds.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `promptStyle` (per agent) | select `littlewhale` \| `deepseek` \| `kilo` \| `unsloth` | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
| `harnessIdentity` (per agent) | select `none` \| `deepseek` \| `kilo-soul` | `none` | `deepseek` | `kilo-soul` | `none` |
| `fallbackPrompt` (per agent, advanced) | select `name-only` \| `deepseek-persona` \| `per-model` | `name-only` | `deepseek-persona` | `per-model` | `name-only` |
| `sectionOrder` (per agent, advanced) | select `littlewhale` \| `deepseek` \| `kilo` \| `unsloth` | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
| `promptVariables` | toggle | off | off | off | on |

```js
options: { "system-prompt-assembly": { promptStyle: "littlewhale", harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false } }
```

The slot orders ([`sections.mjs`](sections.mjs)):

| `sectionOrder` | Order |
|---|---|
| `littlewhale` | date, identity, environment, instructions, tool guidance, **agent prompt**, skills, memory, tail |
| `deepseek` | DeepSeek Harness's own numbers: identity, **agent prompt**, plan, team, tool sections, tail |
| `kilo` | date, identity, **agent prompt**, environment, memory, instructions, tools, skills, tail |
| `unsloth` | date, identity, instructions, environment, **agent prompt**, memory, tools, skills, tail |

With `promptVariables` on, `{{$date}}` (`YYYY-MM-DD`), `{{$time}}` (`HH:MM:SS`), and `{{$now}}` (`YYYY-MM-DDTHH:MM:SS±HH:MM`) are replaced in the agent's prompt, in the date-time feature's `timeZone` (the machine's when empty); any other `{{name}}` stays as written. `{{$time}}` changes every request, so the provider cannot reuse its cache.

### For other features: sections and the wording style

- `promptStyleOf(definition, agent)` ([`style.mjs`](style.mjs)): the agent's `promptStyle`, else the harness's, else the preset's. A feature passes it to its plugin and words its texts by it.
- `registerSection(ctx, slot, text)` ([`sections.mjs`](sections.mjs)): registers a system-prompt section in a slot (`date`, `identity`, `environment`, `references`, `instructions`, `toolGuidance`, `skills`, `memory`) from a plugin mounted in the agent's preset. `text` is a string or a function of DeepSeek Harness's assembly context; an empty text leaves the section out. The `skills` and `memory` slots are kept for the features of those names: each registers its section there, and this feature places it.
- A feature registers its sections when its plugin starts; inside the `system-prompt/assemble` waterfall it only edits texts, after `next()`. This feature sets the agent prompt before the others run and places every section after them.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. It registers the identity section, then joins DeepSeek Harness's `system-prompt/assemble` waterfall in the agent's scope: before `next()` it sets the persona section (the baseline's `deployment:persona-prefix`) to the trimmed prompt with interpolation off, or to the fallback ([`prompts.mjs`](prompts.mjs)); after `next()` it maps every section's order to `slot × 100000 + order` ([`sections.mjs`](sections.mjs)). DeepSeek Harness compares the assembled sections with the last ones it sent and appends only changed ones, so nothing here writes to the session log itself.

## What it took from which project

- **DeepSeek Harness:** the identity sentence and persona (`packages/sdk`), section orders and the admission of changed sections (`packages/core/system-prompt`).
- **Kilo Code** (MIT, commit 7c44bcc): `soul.txt`, the per-model prompt choice (`session/system.ts`, `provider()`), and its section order.
- **Unsloth Studio** (AGPL-3.0, commit 2453070): the `{{$date}}`, `{{$time}}`, `{{$now}}` variables and their pattern (`chat-adapter.ts`), and its order: the client's prompt, then the server's additions.

## Limits

- A definition holds one prompt per agent; joining several library prompts into one is the client's work.
- The `littlewhale` order is LittleWhale's own: Unsloth Studio's literal order puts the tool nudge after the agent prompt, which `unsloth` keeps.
- `per-model` reads Kilo Code's prompt files from `vendor/kilo`; a model id matching no family gets `default.txt`.
- An invalid `timeZone` is refused by the date-time feature when it is mounted; without it, the variables fall back to the machine's zone.
