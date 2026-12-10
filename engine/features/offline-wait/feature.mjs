// The offline-wait feature: when a provider's host cannot be reached, wait for it to come back instead of ending
// the turn, up to `offlineWait` minutes. The rule is rule.mjs; plugin.mjs waits, probing through the gateway.
import { probeURL } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "offline-wait",
  title: "Offline wait",
  summary: "Waiting for a provider that cannot be reached to come back, instead of ending the turn.",
  options: [
    {
      id: "offlineWait",
      kind: "number",
      min: 0,
      max: 10080,
      unlimited: true,
      label: "Wait for an offline provider (min)",
      help: "When the provider's host cannot be reached, how many minutes to wait for it to come back before the turn ends with the error OFFLINE. 0 does not wait; no limit waits until the turn is stopped. Only the provider's own address is probed.",
      presets: { littlewhale: 0, deepseek: 0, kilo: null, unsloth: 0 },
      from: { deepseek: "no offline state", kilo: "offline status: waits until the host returns or the user rejects", unsloth: "no offline state" },
    },
  ],
  behaviors: [
    { id: "offline-then-restored", text: "A provider whose host refuses connections puts the agent in an offline wait; when the host returns, the request is sent again and the turn completes.", on: "scripted" },
    { id: "wait-expired", text: "When the host stays unreachable longer than offlineWait, the turn ends with the error code OFFLINE.", on: "scripted" },
    { id: "slow-is-not-offline", text: "A host that answers but slowly never enters the offline wait.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with each runtime route's probe address.
   * @param {{ options: { offlineWait: number | null }, routes: Record<string, string>, baseURLs: Record<string, string> }} input
   */
  compile({ options, routes, baseURLs }) {
    const probes = {};
    for (const [providerId, route] of Object.entries(routes)) if (baseURLs[providerId]) probes[route] = probeURL(baseURLs[providerId]);
    return { root: [{ id: "littlewhale-offline-wait", name: PLUGIN, config: { offlineWait: options.offlineWait, probes } }] };
  },
};
