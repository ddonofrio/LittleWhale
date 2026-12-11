// The models of a definition that are not chat models: `services`, one entry per kind of service a tool may need
// (embeddings, images, video, speech, transcription), each naming a provider of the definition and a model of it,
// with settings of its own beside them. Checks them and returns them completed; it never throws on bad input.
// Reaching a service is the runtime's job (runtime/services.mjs); a tool says which service it needs in its
// family's declaration (`needs: { service }`), and compile leaves it out with a note when the definition has none.

/**
 * The services the engine knows, in order, each with a title and a line on what it is for, for a client's form
 * (`engine.services()`). Which tools need one is in each tool's `needs` (`engine.tools()`).
 */
export const SERVICES = [
  { id: "embeddings", title: "Embeddings", summary: "Turns text into vectors, so files, documents, and earlier conversation are searched by meaning as well as by words." },
  { id: "image", title: "Images", summary: "Makes and edits pictures." },
  { id: "video", title: "Video", summary: "Makes short videos." },
  { id: "speech", title: "Speech", summary: "Reads text aloud as audio." },
  { id: "transcription", title: "Transcription", summary: "Writes down what is said in audio." },
];

/** The services the engine knows, by id. */
export const SERVICE_IDS = SERVICES.map((service) => service.id);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const shown = (value) => (value === undefined ? "missing" : JSON.stringify(value));

/**
 * Check a definition's `services` and complete them.
 * @param {unknown} value  the definition's `services`, which may be left out
 * @param {string[]} providerIds  the definition's providers
 * @param {(path: string, message: string) => void} report
 * @returns {Record<string, import("./types.mjs").Service>}  each service, its settings kept as given
 */
export function checkServices(value, providerIds, report) {
  if (value === undefined) return {};
  if (!isObject(value)) {
    report("services", `services must be an object of services by id, such as { "embeddings": { "providerId": "openrouter", "modelId": "baai/bge-base-en-v1.5" } }.`);
    return {};
  }
  const services = {};
  for (const [id, service] of Object.entries(value)) {
    const path = `services.${id}`;
    if (!SERVICE_IDS.includes(id)) {
      report(path, `There is no service ${shown(id)}. Use one of ${SERVICE_IDS.join(", ")}.`);
      continue;
    }
    if (!isObject(service)) {
      report(path, `The ${id} service must be an object: { providerId, modelId }, with any settings of its own beside them.`);
      continue;
    }
    let ok = true;
    if (!providerIds.includes(service.providerId)) {
      report(`${path}.providerId`, `The ${id} service names no provider of the definition (${shown(service.providerId)}). Name one of ${providerIds.join(", ") || "the providers, once there is one"}.`);
      ok = false;
    }
    if (typeof service.modelId !== "string" || !service.modelId.trim()) {
      report(`${path}.modelId`, `The ${id} service has no modelId. Give the model's id at its provider.`);
      ok = false;
    }
    if (ok) services[id] = structuredClone(service);
  }
  return services;
}

/**
 * The provider ids a definition's services name.
 * @param {{ services?: Record<string, { providerId: string }> }} definition
 * @returns {string[]}
 */
export function serviceProviderIds(definition) {
  return [...new Set(Object.values(definition?.services ?? {}).map((service) => service.providerId))];
}
