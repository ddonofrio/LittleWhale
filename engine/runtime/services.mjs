// The services of a node, as a Cordis plugin at the root: it provides `littlewhaleServices`, through which a tool or
// a feature reaches a model that is not a chat model (embeddings, images, video, speech, transcription). A request
// for a service goes to its provider through the gateway, which adds the provider's key and forwards any path under
// the provider's route (gateway/README.md); the answer comes back as the provider gave it. Which services a node has,
// and where each is, compile says (compile/providers.mjs `serviceRoutes`); what a request asks for is the caller's.
// It keeps no state but its configuration.

/** Cordis plugin name. */
export const name = "littlewhale-services";

/**
 * The address of a path of a service's provider at the gateway.
 * @param {{ baseURL: string }} route
 * @param {string} path  such as `/embeddings`, under the provider's base URL
 * @returns {string}
 */
export function serviceURL(route, path) {
  return `${route.baseURL.replace(/\/+$/, "")}/${String(path).replace(/^\/+/, "")}`;
}

/**
 * The JSON body sent for a service: the caller's, with the service's model when the caller names none.
 * @param {{ modelId: string }} route
 * @param {Record<string, unknown>} body
 * @returns {Record<string, unknown>}
 */
export function serviceBody(route, body = {}) {
  return { model: route.modelId, ...body };
}

/**
 * The provider's own words for an answer that is not a success, or a sentence naming the status.
 * @param {string} id  the service
 * @param {{ status: number, json?: any, text?: string }} answer
 * @returns {string}
 */
export function serviceError(id, answer) {
  const said = answer.json?.error?.message ?? answer.json?.message ?? (typeof answer.json?.error === "string" ? answer.json.error : null) ?? (answer.text ? answer.text.slice(0, 300) : null);
  return `The ${id} service answered with status ${answer.status}${said ? `: ${String(said).trim()}` : "."}`;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ services?: Record<string, { providerId: string, modelId: string, baseURL: string, api: string, settings?: Record<string, unknown> }> }} config
 */
export function apply(ctx, config) {
  const routes = config?.services ?? {};

  /**
   * Send a request to a service's provider and return its answer.
   * @param {string} id  the service, such as `embeddings`
   * @param {{ path: string, body?: Record<string, unknown>, form?: FormData, method?: string, signal?: AbortSignal, session?: string }} request
   *   `form`, in place of `body`, is sent as multipart/form-data (a transcription's audio file), with the service's
   *   model when it names none
   * @returns {Promise<{ ok: boolean, status: number, contentType: string, json: any, text: string, bytes: Buffer }>}
   */
  async function request(id, { path, body, form, method = "POST", signal, session } = {}) {
    const route = routes[id];
    if (!route) throw new Error(`This harness has no ${id} service. Name a model for it in the definition's services.${id}.`);
    // A form's content type, with its boundary, is fetch's to set.
    const headers = form ? { "x-littlewhale-purpose": id } : { "content-type": "application/json", "x-littlewhale-purpose": id };
    if (session) headers["x-littlewhale-session"] = String(session);
    if (form && !form.has("model")) form.set("model", route.modelId);
    const sent = method === "GET" ? {} : { body: form ?? JSON.stringify(serviceBody(route, body)) };
    let response;
    try {
      response = await fetch(serviceURL(route, path), { method, headers, ...sent, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(`The ${id} service could not be reached: ${error?.cause?.message ?? error?.message ?? error}.`, { cause: error });
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? "";
    const text = /json|text/.test(contentType) || !contentType ? bytes.toString("utf8") : "";
    let json = null;
    if (/json/.test(contentType) || (!contentType && text.trim().startsWith("{"))) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { ok: response.ok, status: response.status, contentType, json, text, bytes };
  }

  ctx.provide("littlewhaleServices", {
    /** Whether the node has a service. */
    has: (id) => Object.hasOwn(routes, id),
    /** A service's provider, model, and settings, or null. */
    get: (id) => (Object.hasOwn(routes, id) ? { providerId: routes[id].providerId, modelId: routes[id].modelId, api: routes[id].api, settings: { ...routes[id].settings } } : null),
    /** The ids of the node's services. */
    ids: () => Object.keys(routes),
    request,
    /** The sentence for an answer that is not a success. */
    errorText: serviceError,
  });
}
