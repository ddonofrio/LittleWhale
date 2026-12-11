// The user-questions rules, as plain functions: the tool result an answer becomes (Kilo Code's words), what the
// model reads when the user dismissed the questions, when no answer came in time, and when nobody can answer, and
// whether an agent is offered the tool under the feature's options. The ask-user family's plugin applies them.

/**
 * The tool result of a dismissed question. From Kilo Code, packages/opencode/src/kilocode/tool/question.ts
 * (`dismissedResult`), commit 7c44bcc, MIT.
 */
export const DISMISSED_TEXT = "User dismissed the question.";

/** Sent when no client can answer the question, such as for an agent the client does not follow. */
export const NO_ANSWERER_TEXT = "Nobody can answer questions in this run, so the question was not asked. Continue without asking: choose a sensible default, or say in your answer what you need to know.";

/** What an answer to a question the user left blank reads as. From Kilo Code, packages/opencode/src/tool/question.ts. */
const UNANSWERED = "Unanswered";

/**
 * The tool result of an answer: each question with what the user chose or wrote. From Kilo Code,
 * packages/opencode/src/tool/question.ts (`formatted`, `output`), commit 7c44bcc, MIT.
 * @param {{ id: string, question: string }[]} questions
 * @param {{ id: string, selected: string[], custom?: string }[]} answers
 * @returns {string}
 */
export function answerText(questions, answers) {
  const formatted = questions
    .map((question) => {
      const answer = answers.find((item) => item.id === question.id);
      const parts = [...(answer?.selected ?? []), ...(answer?.custom ? [answer.custom] : [])];
      return `"${question.question}"="${parts.length ? parts.join(", ") : UNANSWERED}"`;
    })
    .join(", ");
  return `User has answered your questions: ${formatted}. You can now continue with the user's answers in mind.`;
}

/**
 * The tool result when no answer came before the time-out; the client's question is withdrawn.
 * @param {number} seconds
 * @returns {string}
 */
export function timeoutText(seconds) {
  return `The user did not answer within ${seconds} seconds, and the question was withdrawn. Continue without the answer: choose a sensible default and say which you chose. Do not treat the silence as permission.`;
}

/**
 * The feature's options for one agent: the harness's, with the agent's own over them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options
 * @returns {{ askUser: boolean, askUserTimeoutSeconds: number | null, dismissEndsTurn: boolean }}
 */
export function questionOptions(definition, agent, options) {
  return { askUser: true, askUserTimeoutSeconds: null, dismissEndsTurn: false, ...options?.["user-questions"], ...definition?.agentOptions?.[agent?.id]?.["user-questions"] };
}

/**
 * Why an agent is not offered ask_user_question, as the sentence a note gives after "the tool … is not offered
 * to …: ", or null.
 * @param {{ askUser: boolean }} options
 * @returns {string | null}
 */
export function askRefusal(options) {
  return options.askUser ? null : "the harness does not let it ask the user (askUser is off)";
}
