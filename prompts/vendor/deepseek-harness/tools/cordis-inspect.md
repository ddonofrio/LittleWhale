---
name: cordis_inspect tool
source: packages/extensions/tool-cordis/src/index.ts:21
kind: tool
used: Tool schema sent to the model when the tool-cordis plugin is loaded, for read-only runtime API discovery during plugin development.
---

Inspect runtime APIs before writing or configuring plugins. Omit query to discover providers, methods, and input schemas; then query an exact entry from that directory. Read-only: cannot invoke business Service methods or modify the runtime. Client queries require a connected page.

## Parameters

- query: (no description)
  - platform: Provider platform. (one of: host, client)
  - provider: Provider ID from the directory.
  - method: Method name from the directory.
  - input: Arguments matching the method's input schema.
