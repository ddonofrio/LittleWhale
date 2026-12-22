// The offline-wait feature: when a provider is away, because its host cannot be reached or answers that it is not
// serving now, wait for it to come back instead of ending the turn, up to `offlineWait` minutes. The rule is
// rule.mjs; plugin.mjs waits, probing an unreachable host through the gateway and sending the request again to a
// host that answers. It holds for every model request of a run, an agent's own and those made on the side
// (runtime/side-request.mjs).
import { probeURL } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "offline-wait",
  title: "Offline wait",
  summary: "Waiting for a provider that is away (its host cannot be reached, or answers that it is not serving now) to come back, instead of ending the turn.",
  options: [
    {
      id: "offlineWait",
      kind: "number",
      min: 0,
      max: 10080,
      unlimited: true,
      label: "Wait for an offline provider (min)",
      help: "When the provider is away, how many minutes to wait for it to come back before the turn ends with the error OFFLINE. Every model request of a run waits so: the agents' own, and those made beside them, such as a planner's or a summary's. It is away when its host cannot be reached (its own address is probed every 3 s), or when its host answers that it is not serving now: stopping, starting, loading its model, with no model loaded, or behind a gateway that answers 502, 503 or 504 (the request is sent again after 3 s, then twice as long each time, up to 30 s). A busy provider is not away. 0 does not wait; no limit waits until the turn is stopped.",
      presets: { littlewhale: 0, deepseek: 0, kilo: null, unsloth: 0 },
      from: { deepseek: "no offline state", kilo: "offline status: waits until the host returns or the user rejects", unsloth: "no offline state" },
    },
  ],
  behaviors: [
    { id: "offline-then-restored", text: "A provider whose host refuses connections puts the agent in an offline wait; when the host returns, the request is sent again and the turn completes.", on: "scripted" },
    { id: "wait-expired", text: "When the host stays unreachable longer than offlineWait, the turn ends with the error code OFFLINE.", on: "scripted" },
    { id: "slow-is-not-offline", text: "A host that answers but slowly never enters the offline wait.", on: "scripted" },
    { id: "not-serving-then-serving", text: "A host that stays up and answers that it is not serving (shutting down, its model server lost, no model loaded) puts the agent in one offline wait across those answers; the request is sent again until it goes through, and the turn completes.", on: "scripted" },
    { id: "not-serving-expired", text: "When the host keeps answering that it is not serving longer than offlineWait, the turn ends with the error code OFFLINE.", on: "scripted" },
    { id: "side-request-waits", text: "A request a part of the engine makes on the side, such as a compaction's summary or a parent's decision on a subagent's approval, waits for its provider by the same rule; whoever asked gets the answer late and never sees the failure.", on: "scripted" },
    { id: "one-outage", text: "However many requests wait for one provider at once, the person is told once that it is away and once that it is back; each requester has its own records.", on: "scripted" },
    { id: "busy-is-not-away", text: "A provider that is serving but busy (429, overloaded) never enters the offline wait; its failures stay with the retries.", on: "scripted" },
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
