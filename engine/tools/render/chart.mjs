// The chart tool's rule, as a pure function: Kilo Code's validation of a Chart.js v4 configuration and its one
// normalization, an `area` chart drawn as a filled line. Ported from Kilo Code,
// vendor/kilo/packages/opencode/src/kilocode/tool/chart.ts (commit 7c44bcc, MIT), with its result texts.

/** Sent when `spec` is not JSON (Kilo Code's text). */
export const INVALID_JSON = "Invalid chart spec: could not parse JSON. If you are trying to render a diagram or mermaid chart, do NOT use the chart tool — write a mermaid fenced code block in your text response instead.";

/** Sent when `spec` has no `type` or no `data` (Kilo Code's text). */
export const INVALID_SPEC = 'Invalid chart spec: must be a Chart.js v4 config with "type" and "data" fields. If you are trying to render a mermaid diagram, do NOT use the chart tool — write a mermaid fenced code block in your text response instead.';

/** Sent when the call has no title. */
export const NO_TITLE = "chart needs a title, a short label for the chart.";

/**
 * The chart a call describes, or the sentence that refuses it.
 * @param {{ title?: unknown, description?: unknown, spec?: unknown }} args
 * @returns {{ chart: { title: string, description: string | null, spec: Record<string, any> } } | { error: string }}
 */
export function chartOf(args) {
  const title = typeof args?.title === "string" ? args.title.trim() : "";
  if (!title) return { error: NO_TITLE };
  let spec;
  try {
    // A model that sends the configuration as an object instead of a string meant the same thing.
    spec = typeof args.spec === "string" ? JSON.parse(args.spec) : args.spec;
  } catch {
    return { error: INVALID_JSON };
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec) || !("type" in spec) || !("data" in spec)) {
    return { error: args.spec === undefined ? INVALID_JSON : INVALID_SPEC };
  }
  // "area" is not a Chart.js type: a line with fill.
  if (spec.type === "area") {
    spec.type = "line";
    if (spec.data && Array.isArray(spec.data.datasets)) spec.data.datasets = spec.data.datasets.map((dataset) => ({ fill: true, ...dataset }));
  }
  const description = typeof args.description === "string" && args.description.trim() ? args.description.trim() : null;
  return { chart: { title, description, spec } };
}
