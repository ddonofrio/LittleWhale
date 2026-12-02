---
name: Chart tool
source: packages/opencode/src/kilocode/tool/chart.ts:28
kind: tool
used: Sent as the description of the `chart` tool in the VS Code client.
---

Render a data visualization chart using a Chart.js v4 config. Use this when the user explicitly asks for a chart, graph, or plot. Supported types: bar, bubble, pie, doughnut, line (use fill:true for area charts), mixed, polarArea, radar, scatter. Do NOT use this for diagrams, flowcharts, sequence diagrams, or any mermaid content — write those as mermaid fenced code blocks in your text response instead. After calling this tool, do NOT output the JSON spec or raw data in your text response — the chart is the response.

## Parameters

- title: Short label for the chart shown in the tool header
- description: Optional subtitle shown below the title
- spec: A Chart.js v4 configuration serialized as a JSON string. Pass the JSON object as a plain string value — do not nest objects, do not escape quotes manually. Example: '{"type":"bar","data":{"labels":["A","B"],"datasets":[{"data":[1,2]}]}}'
