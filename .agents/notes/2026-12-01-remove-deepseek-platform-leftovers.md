# Remove DeepSeek platform leftovers

Two packages that only served DeepSeek's own website and brand were removed.

- Deleted `packages/experimental/deepseek-chat-import` (`ctx.deepseekChatImport`), which imported chat-export ZIPs from the DeepSeek website as Sessions. It left the official and experimental bundle lists, the CLI dependencies, the generated catalogs, its feature decision and its Web e2e test. The creation-recommendations Web replay was refreshed because its recorded plugin list named the bundle.
- Deleted `packages/client/ui-brand-official`, which filled the sidebar brand slots with DeepSeek Harness artwork on `official` builds and played the pixel whale on the blank home. The shell fallbacks (the fish mark and the build label) now render in every profile. Client-runtime tests that used it as the provided row now use `ui-attachment`.
- `deepseek-auth` stays: it only handles the DeepSeek API key.
