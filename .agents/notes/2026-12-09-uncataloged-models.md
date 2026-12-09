# Serve models the pi-ai catalog lacks

A run whose agent used a model that DeepSeek Harness's installed pi-ai catalog does not describe yet, such as a provider's newest release on OpenRouter, failed: the catalog route only serves the models it knows.

- [`web/runtime/pi-ai-catalog.mjs`](../../web/runtime/pi-ai-catalog.mjs) reads the installed catalog's chat models for a provider, with each one's wire protocol.
- [`web/runtime/dsh-patch.mjs`](../../web/runtime/dsh-patch.mjs) lists every model of such a route, with the route's protocol, when a model is missing from the catalog. When the catalog's models of that route speak another protocol, the route is left as it is and the run notes which models it cannot serve.
