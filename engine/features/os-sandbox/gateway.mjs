// The os-sandbox feature's gateway transform: for an agent whose `escalation` is off, the parameters a tool offers
// for asking wider sandbox access (`sandbox_permissions`, `justification`, which DeepSeek Harness's shell and file
// tools add whenever commands run sandboxed) are taken out of the tool schemas before a request leaves, so the model
// is never offered what it may not use. The plugin marks such an agent's requests with the `sandboxEscalation`
// field. It reads OpenAI Chat Completions bodies; other formats pass untouched.

/** The parameters of an escalation request. */
export const ESCALATION_PARAMETERS = ["sandbox_permissions", "justification"];

/**
 * A request body without the escalation parameters in any tool's schema.
 * @param {{ tools?: { function?: { parameters?: { properties?: Record<string, unknown>, required?: string[] } } }[] }} body
 * @returns {object}
 */
export function withoutEscalation(body) {
  if (!Array.isArray(body?.tools)) return body;
  for (const tool of body.tools) {
    const parameters = tool?.function?.parameters;
    if (!parameters?.properties) continue;
    for (const name of ESCALATION_PARAMETERS) delete parameters.properties[name];
    if (Array.isArray(parameters.required)) parameters.required = parameters.required.filter((name) => !ESCALATION_PARAMETERS.includes(name));
  }
  return body;
}

/** The transform. */
export const escalationTransform = {
  id: "os-sandbox",
  applies: (context) => context.fields?.sandboxEscalation === "off",
  request: (body) => withoutEscalation(body),
};
