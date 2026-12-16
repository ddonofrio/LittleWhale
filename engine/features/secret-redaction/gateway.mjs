// The secret-redaction feature's gateway transform: before a request leaves for a provider, the node's own provider
// keys are masked wherever they appear in the messages' text, such as a tool result that read a file holding one.
// The keys stay on the host, where the gateway reads them from its context (`context.keys`), so the runtime never
// holds them; the session log keeps what the tool returned, and the user is told of each masking in a notice.
import { MASK, redactMessages } from "./rule.mjs";

/** Told to the user, through the exchange's notes, when a provider key was masked in what a model is sent. */
export const KEY_MASKED_NOTE = `secret-redaction: a provider key in the conversation was sent to the model as ${MASK}.`;

/** The transform. It reads OpenAI Chat Completions and Responses bodies; other formats pass untouched. */
export const providerKeysTransform = {
  id: "secret-redaction",
  applies: (context) => Array.isArray(context.keys) && context.keys.length > 0,
  request(body, context) {
    if (redactMessages(body, context.keys) > 0) context.note(KEY_MASKED_NOTE);
    return body;
  },
};
