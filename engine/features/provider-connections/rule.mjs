// The provider-connections rules, as plain functions: which provider addresses are refused, and which rejected
// requests are sent again with the output cap under its other name. plugin.mjs and transforms.mjs apply them.

/** Cloud metadata services, which hand out the machine's credentials: never a provider. */
export const METADATA_HOSTS = ["169.254.169.254", "metadata.google.internal", "metadata", "100.100.100.200", "fd00:ec2::254", "[fd00:ec2::254]"];

/**
 * Why a provider's base URL is refused, or null when it is not.
 * @param {string} baseURL
 * @returns {string | null}
 */
export function refusedAddress(baseURL) {
  let host;
  try {
    host = new URL(baseURL).hostname.toLowerCase();
  } catch {
    return null;
  }
  return METADATA_HOSTS.includes(host) ? `${host} is a cloud metadata service, which hands out the machine's credentials, not a model provider` : null;
}

/**
 * The text of the error compile raises for a refused address.
 * @param {string} providerId
 * @param {string} reason
 * @returns {string}
 */
export function refusedText(providerId, reason) {
  return `The provider "${providerId}" was refused: ${reason}. Give it the address of a model provider.`;
}

/** The two names of the output cap in Chat Completions. */
export const TOKEN_FIELDS = ["max_tokens", "max_completion_tokens"];

/**
 * The name a rejected request's output cap should take, when the provider's 400 says the one sent is not
 * supported, or null.
 * @param {{ status?: number, message?: string }} failure
 * @returns {"max_tokens" | "max_completion_tokens" | null}
 */
export function tokenFieldRefit(failure = {}) {
  if (failure.status !== 400 && !/^(?:HTTP\s+)?400\b/.test(String(failure.message ?? ""))) return null;
  const message = String(failure.message ?? "");
  const rejects = (field) => new RegExp(`(?:unsupported|unrecognized|unknown|not supported|not allowed|invalid)[^.]*['"\`]?${field}\\b|['"\`]?${field}['"\`]?[^.]*(?:is not supported|unsupported|not allowed|unrecognized|unknown)`, "i").test(message);
  if (rejects("max_completion_tokens")) return "max_tokens";
  if (rejects("max_tokens")) return "max_completion_tokens";
  return null;
}

/**
 * A Chat Completions body with its output cap under `name`.
 * @param {Record<string, unknown>} body
 * @param {"max_tokens" | "max_completion_tokens"} name
 * @returns {Record<string, unknown>}
 */
export function renameTokenField(body, name) {
  const other = name === "max_tokens" ? "max_completion_tokens" : "max_tokens";
  if (other in body) {
    if (!(name in body)) body[name] = body[other];
    delete body[other];
  }
  return body;
}
