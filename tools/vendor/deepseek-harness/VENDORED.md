# Vendored tools: DeepSeek Harness

The files in this folder describe the tools DeepSeek Harness offers its models, as of LittleWhale's `vendor/deepseek` tree (LittleWhale commit 47a798b6d23ba1eebd883cb57cf4647a062094e8). They remain under the MIT license in [LICENSE](LICENSE).

Parameters were taken from the tool definitions in the harness source and checked against the rendered tool schemas in its `snapshots/**/tool-schemas.expected.json`. Descriptions are verbatim; configuration values appear as `{{placeholders}}` only where no rendered default exists. Each file's `prompt` and `guidance` link the matching files in [prompts/vendor/deepseek-harness](../../../prompts/vendor/deepseek-harness/VENDORED.md). This folder is a read-only reference: refresh it whenever `vendor/deepseek` changes.
