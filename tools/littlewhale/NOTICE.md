# Adapted tools

Some of LittleWhale's tools adapt another project's tool: the engine runs that tool's job with a description or parameters changed where the project's text speaks of something the engine does not have. Each file's `source` names the tool it adapts, and its prompt, under [prompts/littlewhale/tools](../../prompts/littlewhale/tools/NOTICE.md), says what was changed. The project's own text stays in the prompt library under `prompts/vendor/`, as the reference of what that project sends. [engine/docs/provenance.md](../../engine/docs/provenance.md) lists the adapted tools.

| Tools | Adapted from | License |
|---|---|---|
| `notebook_read`, `notebook_edit`, `notebook_execute` (`code/`), `repo_clone` (`knowledge/`) | Kilo Code, commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9 | MIT, copyright Kilo Code and opencode: [LICENSE.kilo](LICENSE.kilo) |
| `generate_audio`, `transcribe`, `analyze_audio` (`media/`), `browser_navigate`, `browser_scroll`, `browser_press_key`, `browser_screenshot`, `browser_history`, `browser_tabs` (`web/`) | Unsloth Studio, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8 | AGPL-3.0, copyright the Unsloth AI Inc. team, as LittleWhale's own code ([LICENSE](../../LICENSE)) |

The parameter descriptions these files keep from those projects remain under those projects' licenses.
