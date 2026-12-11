# LittleWhale

LittleWhale is an agent harness for small models: the runtime, tools, and interface an agent needs, tuned for models that run on modest hardware.

It is built by reusing open-source work rather than starting from nothing. The first piece is [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), whose agent runtime, Host, SDKs, and Desktop shell live under [`vendor/deepseek`](vendor/deepseek/README.md). Pieces from other projects, such as Unsloth, will join it under `vendor/` as they are adopted.

## Status

Early development. The Web interface is being rebuilt from scratch; until it lands, `dsh web` opens a placeholder page while the Host, its API, and the agent run normally.

## Repository layout

| Path | Contents |
|---|---|
| [`vendor/deepseek/`](vendor/deepseek/README.md) | DeepSeek Harness monorepo, kept as a self-contained pnpm workspace |
| [`engine/`](engine/README.md) | Little Whale Harness, the engine that runs a harness: agents, swarms, the loop, tools, and context, each behavior an option a definition sets; a client embeds it through [`engine/index.mjs`](engine/docs/api.md) |
| [`web/`](web/README.md) | LittleWhale Web interface and UI palette, whose workflow runs work on the engine; run it with `npm run start:web` from the repository root |
| [`.agents/notes/`](.agents/notes/README.md) | Development log |
| [`AGENTS.md`](AGENTS.md) | Instructions for coding agents working in this repository |

LittleWhale's own packages and applications will live at the root, next to `vendor/`.

## Run from source

```sh
git clone https://github.com/ddonofrio/LittleWhale.git
cd LittleWhale/vendor/deepseek
pnpm install
pnpm run build
pnpm dsh web
```

Node.js `^24.22.3` or `>=26.13.1` and pnpm are required.

## License

LittleWhale is licensed under the [GNU Affero General Public License v3.0](LICENSE). Copyright (c) 2026 Diego Lucio D'Onofrio.

Vendored code keeps its original license, found in each directory under `vendor/`: [`vendor/deepseek`](vendor/deepseek/LICENSE) is MIT, Copyright (c) 2026 DeepSeek.
