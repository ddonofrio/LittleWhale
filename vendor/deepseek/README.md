# DeepSeek Harness (vendored)

This directory is a vendored copy of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`), an agent harness built on an everything-is-a-plugin architecture powered by [Cordis](https://github.com/cordiverse/cordis). LittleWhale reuses its agent runtime, Host, data layer, SDKs, and Desktop shell; the Web presentation layer was removed to be rebuilt (see the [LittleWhale development log](../../.agents/notes/README.md)).

## Run

### Run from source

This directory is a self-contained pnpm workspace; run every command from here:

```sh
pnpm install
pnpm run build
pnpm dsh web
```

Review the [safety notice](SAFETY.md) before running the project.

## Find your way around

| Looking for | Start at |
|---|---|
| How the system fits together | [docs/architecture.md](docs/architecture.md) |
| Building, testing, and the TypeScript project layout | [docs/development.md](docs/development.md) |
| Rules for changing code here | [AGENTS.md](AGENTS.md) |
| The package groups and what each owns | [packages/README.md](packages/README.md) |
| One package | `packages/<group>/<package>/README.md` |
| A subsystem in depth | [docs/subsystems/](docs/subsystems/README.md) |
| Why something is the way it is | [docs/decisions/](docs/decisions/README.md) |
| Applications (CLI, Web build, Desktop) | `apps/<name>/` |
| Vendored Cordis | [vendor/README.md](vendor/README.md) |

Package names keep the upstream `@deepseek-ai/dsh-*` scope and the CLI keeps the `dsh` command.

## License

[MIT](LICENSE), Copyright (c) 2026 DeepSeek. Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
