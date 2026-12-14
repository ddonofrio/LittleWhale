// The output-sanitizer feature's rules: what is wrong with a rule, the usable rules of a list, and what the rules
// make of an answer's text and of one tool call, with each application that changed something. Plain functions; the
// plugin applies them to a stream (stream.mjs, plugin.mjs). It does not read streams or write records.

/** Where a rule cleans: the answer's text, a tool call's name, or a tool call's arguments as the model wrote them. */
export const WHERE = ["text", "tool-name", "tool-arguments"];

/**
 * @typedef {object} Rule  one rule as the option holds it
 * @property {"text" | "tool-name" | "tool-arguments"} where
 * @property {string} tool  the tool whose calls it cleans, as the call names it; empty for every tool, and for text
 * @property {string} match  a regular expression, as JavaScript's RegExp reads it; every match is replaced
 * @property {string} replace  the replacement, with `$1` and the other patterns String.prototype.replace takes
 */

/**
 * @typedef {object} UsableRule  a rule with no problem, numbered as the list numbers it from 1
 * @property {number} rule
 * @property {string} where
 * @property {string} tool
 * @property {string} match
 * @property {string} replace
 */

/**
 * @typedef {object} Application  one rule that changed one text or one call
 * @property {number} rule  the rule's number in its list, from 1
 * @property {string} where
 * @property {string | null} tool  the call's name the rule matched, null for text
 * @property {string[]} found  every match it replaced, in order
 * @property {string} [before]  for a name: the name before
 * @property {string} [after]  for a name: the name after
 */

/** The flags every rule's expression gets: every match is replaced. */
const FLAGS = "g";

/** Why a pattern is not a regular expression, or null when it is one. */
function patternError(match) {
  try {
    new RegExp(match, FLAGS);
    return null;
  } catch (error) {
    return String(error?.message ?? error);
  }
}

/**
 * Everything wrong with a list of rules, one sentence per problem, addressed to whoever writes the rules.
 * @param {Rule[] | undefined} rules
 * @returns {{ rule: number, text: string }[]}
 */
export function ruleProblems(rules) {
  const problems = [];
  (Array.isArray(rules) ? rules : []).forEach((item, index) => {
    const rule = index + 1;
    const report = (text) => problems.push({ rule, text });
    if (!WHERE.includes(item?.where)) return report(`Rule ${rule}'s where is ${JSON.stringify(item?.where)}. Use one of ${WHERE.map((where) => `"${where}"`).join(", ")}.`);
    if (typeof item.match !== "string" || !item.match) return report(`Rule ${rule} has an empty match. Write the pattern of what to clean.`);
    const error = patternError(item.match);
    if (error) return report(`Rule ${rule}'s match ${JSON.stringify(item.match)} is not a regular expression (${error}). Write it as JavaScript's RegExp reads it.`);
    if (item.where === "text" && item.tool) return report(`Rule ${rule} cleans text, which no tool writes. Leave its tool empty.`);
  });
  return problems;
}

/**
 * The rules of a list that have no problem, each with its number in the list.
 * @param {Rule[] | undefined} rules
 * @returns {UsableRule[]}
 */
export function usableRules(rules) {
  const list = Array.isArray(rules) ? rules : [];
  const bad = new Set(ruleProblems(list).map((problem) => problem.rule));
  return list.flatMap((item, index) => (bad.has(index + 1) ? [] : [{ rule: index + 1, where: item.where, tool: item.tool ?? "", match: item.match, replace: item.replace ?? "" }]));
}

/** One rule applied to one text: the new text and every match it replaced. */
function applyRule(text, rule) {
  const found = [...text.matchAll(new RegExp(rule.match, FLAGS))].map((match) => match[0]);
  return { text: text.replace(new RegExp(rule.match, FLAGS), rule.replace), found };
}

/**
 * The text rules applied to an answer's text, in their order.
 * @param {string} text
 * @param {UsableRule[]} rules
 * @returns {{ text: string, applications: Application[] }}
 */
export function sanitizeText(text, rules) {
  const applications = [];
  let current = text;
  for (const rule of rules.filter((item) => item.where === "text")) {
    const result = applyRule(current, rule);
    if (result.text === current) continue;
    applications.push({ rule: rule.rule, where: "text", tool: null, found: result.found });
    current = result.text;
  }
  return { text: current, applications };
}

/**
 * The call rules applied to one tool call: the name rules first, each to the calls of its tool as the model named it,
 * then the argument rules, each to the calls of its tool as the name rules left it.
 * @param {{ id?: string, name: string, arguments: string }} call
 * @param {UsableRule[]} rules
 * @returns {{ call: { id?: string, name: string, arguments: string }, applications: Application[] }}
 */
export function sanitizeCall(call, rules) {
  const applications = [];
  const written = call.name;
  let name = call.name;
  let args = call.arguments;
  for (const rule of rules.filter((item) => item.where === "tool-name" && (!item.tool || item.tool === written))) {
    const result = applyRule(name, rule);
    if (result.text === name) continue;
    applications.push({ rule: rule.rule, where: "tool-name", tool: name, found: result.found, before: name, after: result.text });
    name = result.text;
  }
  for (const rule of rules.filter((item) => item.where === "tool-arguments" && (!item.tool || item.tool === name))) {
    const result = applyRule(args, rule);
    if (result.text === args) continue;
    applications.push({ rule: rule.rule, where: "tool-arguments", tool: name, found: result.found });
    args = result.text;
  }
  return { call: { ...call, name, arguments: args }, applications };
}

/**
 * The sentence an application leaves in the session, for whoever reads the run.
 * @param {Application} application
 * @param {{ match: string, replace: string }} rule
 * @returns {string}
 */
export function applicationText(application, rule) {
  const head = `The output sanitizer's rule ${application.rule}`;
  if (application.where === "tool-name") return `${head} renamed the call ${application.before} to ${application.after}.`;
  const count = application.found.length;
  const matches = `${count} ${count === 1 ? "match" : "matches"} of /${rule.match}/`;
  const place = application.where === "text" ? "the answer's text" : `the arguments of a call to ${application.tool}`;
  return `${head} replaced ${matches} in ${place} with ${JSON.stringify(rule.replace)}.`;
}
