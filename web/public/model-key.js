// A model's key: what makes two listed models one model, in the browser and on the server. The server's list of
// models groups by it (GET /api/models), model settings are saved under it (model-settings.json), and a training is
// matched to the model it was made for by it. A provider's id is local to one home, so the key names none: the same
// model served by two providers is one model, and a model with another id is another.

/**
 * The vendor and the model id without the provider's prefixes (`accounts/<account>/models/`, then `<organization>/`),
 * in lower case.
 * @param {string} vendor  who made the model, as the listing names it
 * @param {string} modelId  the id the model goes by at one provider
 * @returns {string}
 */
export function modelKey(vendor, modelId) {
  return `${vendor}\n${modelId.replace(/^accounts\/[^/]+\/models\//, "").replace(/^[^/]+\//, "").toLowerCase()}`;
}
