// Helpers for the workflow family's tests: the children a workflow or Ralph round starts run on the lead's preset
// and model, so the scripted model answers them by routes that recognize their task in the request.

/** The text of every user message of a request, joined. */
export function userText(request) {
  return (request.body?.messages ?? [])
    .filter((message) => message.role === "user")
    .map((message) => (typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("\\n")))
    .join("\\n");
}

/** Whether the request already holds a tool result, so the child has made its call. */
export function answered(request) {
  return (request.body?.messages ?? []).some((message) => message.role === "tool");
}
