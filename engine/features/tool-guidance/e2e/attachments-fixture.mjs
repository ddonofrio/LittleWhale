// The attachments fixture's root plugin: it provides the `littlewhaleAttachments` service the tool-guidance
// feature's grounding nudge reads, listing the configured names for every session. Not a test file itself.

export const name = "littlewhale-attachments-fixture";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ names: string[] }} config
 */
export function apply(ctx, config) {
  ctx.provide("littlewhaleAttachments", { names: () => [...config.names] });
}
