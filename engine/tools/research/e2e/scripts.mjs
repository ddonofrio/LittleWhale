// What the scripted model answers in a research run's end-to-end tests: the plan, each decision, the audit, and the
// report, as JSON or text steps, and the helpers that wait for a run's events. Pure helpers; the tests start the
// harness and the search site.
import { say } from "../../../testing/index.mjs";

/** The brief every test hands to deep_research. */
export const QUESTION = "What do blue whales eat, and how much?";

/** A plan step of the scripted planner. */
export const planStep = (title, query) => ({ title, query });

/**
 * The planner's answer.
 * @param {{ title: string, query: string }[]} steps
 * @returns {object}
 */
export const plan = (steps) => say(JSON.stringify({ title: "Blue whale diet", steps }));

/** A search decision. */
export const search = (query, title = "Searching") => say(JSON.stringify({ action: "search", title, query, researchState: { summary: "Gathering.", gaps: ["diet"], unsupportedClaims: [], nextBridge: "" } }));

/** A fetch decision. */
export const fetchPage = (url, title = "Reading") => say(JSON.stringify({ action: "fetch", title, url, researchState: { summary: "Reading a source." } }));

/** A finish decision. */
export const finish = () => say(JSON.stringify({ action: "finish", title: "Evidence is sufficient", researchState: { summary: "Blue whales eat krill.", gaps: [], unsupportedClaims: [], nextBridge: "" } }));

/**
 * The audit's answer, citing one address.
 * @param {string} url
 * @returns {object}
 */
export const audit = (url) => say(JSON.stringify({ thesis: "Blue whales eat krill.", outline: ["Diet"], supportedClaims: [{ claim: "They eat krill.", sourceUrls: [url] }] }));

/**
 * A report after the boundary marker.
 * @param {string} body
 * @param {object} [options]  the step's options, such as `{ finish: "length" }`
 * @returns {object}
 */
export const report = (body, options) => say(`<!-- UNSLOTH_FINAL_REPORT -->\n${body}`, options);

/**
 * Wait until a run has finished, and return its last event.
 * @param {{ seen: Function }} h
 * @param {number} [timeoutMs]  a live model's run takes longer
 * @returns {Promise<object>}
 */
export async function finished(h, timeoutMs = 30_000) {
  const event = await h.seen("feature", (item) => item.name === "research" && item.data?.phase === "finished", timeoutMs);
  return event.data;
}

/**
 * The run's records in a session log.
 * @param {object[]} events  `h.sessionEvents()`
 * @param {string} [kind]
 * @returns {object[]}
 */
export const records = (events, kind) => events.filter((event) => event.type === "plugin:littlewhale/deep-research-mode" && (!kind || event.data?.kind === kind)).map((event) => event.data);

/**
 * The research requests the lead's model received, by phase: a run's request is told apart by its system prompt.
 * @param {object[]} requests
 * @returns {{ planning: object[], decision: object[], audit: object[], report: object[], recovery: object[] }}
 */
export function researchRequests(requests) {
  const system = (request) => request.body?.messages?.find((message) => message.role === "system")?.content;
  const text = (request) => (typeof system(request) === "string" ? system(request) : (system(request) ?? []).map((part) => part.text ?? "").join(""));
  return {
    planning: requests.filter((request) => text(request).includes("Create a rigorous web research plan")),
    decision: requests.filter((request) => text(request).includes("You are directing an iterative research process")),
    audit: requests.filter((request) => text(request).includes("Build an evidence-to-claim audit")),
    report: requests.filter((request) => text(request).includes("You are writing a rigorous, self-contained research report") && !text(request).includes("The previous synthesis")),
    recovery: requests.filter((request) => text(request).includes("The previous synthesis")),
  };
}

/**
 * The user message of a request.
 * @param {object} request
 * @returns {string}
 */
export function userText(request) {
  const message = request.body?.messages?.findLast((item) => item.role === "user");
  return typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => part.text ?? "").join("");
}
