// The provider-connections feature: how the engine talks to a provider beyond what DeepSeek Harness's adapter does
// on its own. A provider address that is a cloud metadata service is refused when the harness is compiled; a
// request rejected for the name of its output cap is sent again, once, with the other name. The rules are
// rule.mjs; plugin.mjs and transforms.mjs apply the refit.
import { refusedAddress, refusedText } from "./rule.mjs";
import { tokenFieldTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "provider-connections",
  title: "Provider connections",
  summary: "Refusing addresses that are not model providers, and adapting a request to what a provider takes.",
  options: [],
  behaviors: [
    { id: "token-field-refit", text: "A provider 400 rejecting the output cap's name is retried once with the other name, and later requests use it.", on: "scripted" },
    { id: "metadata-host-refused", text: "A provider whose base URL is a cloud metadata service, such as http://169.254.169.254, is refused when the node opens.", on: "scripted" },
  ],
  /**
   * The plugin's root row and its transform; a refused address throws.
   * @param {{ definition: { providers: { id: string, baseURL?: string }[] } }} input
   */
  compile({ definition }) {
    for (const provider of definition.providers) {
      const reason = provider.baseURL ? refusedAddress(provider.baseURL) : null;
      if (reason) throw new Error(refusedText(provider.id, reason));
    }
    return { root: [{ id: "littlewhale-provider-connections", name: PLUGIN, config: {} }], gateway: [tokenFieldTransform] };
  },
};
