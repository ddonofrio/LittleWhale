// The three roles an agent training calls, each a predefined agent in its own harness and workflow (User, the role,
// End) under agents/, swarms/, harnesses/ and workflows/ littlewhale/training/:
//
// - the Matter Lister, run on the reference model once per problem: it reads the reference's two runs and lists the
//   matters of their work, each with the runs that have it (MATTERS_SCHEMA);
// - the judge, run on the judge model for each run: it classes the judged output against those matters
//   (judgeSchema), and never gives a number;
// - the adjuster, run on the adjuster model, one session for the whole training: it edits version/ in its folder and
//   answers why (ADJUSTER_SCHEMA).
//
// Each answers through structured output, mode `tool-required`; its harness holds its schema, and `withSchema` sets
// the one of a call (the judge's names each of the problem's matters). Each reads only its folder, by its
// harness's permission rules and the environment feature; the adjuster writes only in version/. This module gives the
// ids of their items, their schemas, the messages they are sent, and the folders of the Matter Lister and the judge.
// Every function here is pure but the two that prepare a folder, which touch only the folders they are given.
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The ids of each role's predefined items, and the id of its node in its workflow. */
export const ROLES = {
  matterLister: {
    agentId: "1e0a0300-0000-4000-8000-000000000001",
    swarmId: "1e0a0310-0000-4000-8000-000000000001",
    harnessId: "1e0a0320-0000-4000-8000-000000000001",
    workflowId: "1e0a0330-0000-4000-8000-000000000001",
    nodeId: "matter-lister",
  },
  judge: {
    agentId: "1e0a0300-0000-4000-8000-000000000002",
    swarmId: "1e0a0310-0000-4000-8000-000000000002",
    harnessId: "1e0a0320-0000-4000-8000-000000000002",
    workflowId: "1e0a0330-0000-4000-8000-000000000002",
    nodeId: "judge",
  },
  adjuster: {
    agentId: "1e0a0300-0000-4000-8000-000000000003",
    swarmId: "1e0a0310-0000-4000-8000-000000000003",
    harnessId: "1e0a0320-0000-4000-8000-000000000003",
    workflowId: "1e0a0330-0000-4000-8000-000000000003",
    nodeId: "adjuster",
  },
};

/** The Matter Lister's answer: the matters of the reference's work, each with the runs that have it. */
export const MATTERS_SCHEMA = {
  type: "object",
  required: ["matters"],
  properties: {
    matters: {
      type: "array",
      description: "At least one.",
      items: {
        type: "object",
        required: ["text", "in1", "in2"],
        properties: {
          text: { type: "string", description: "One line: a part of the work a person would check, said as what, not how." },
          in1: { type: "boolean", description: "Whether reference-1's work has it." },
          in2: { type: "boolean", description: "Whether reference-2's work has it." },
        },
      },
    },
  },
};

const MATTER_MARK = {
  type: "object",
  required: ["has", "repeated"],
  properties: {
    has: { type: "string", enum: ["whole", "part", "none"], description: "whole: the judged work does all of the matter; part: some of it; none: not at all." },
    repeated: { type: "integer", description: "How many more times than once the judged work does it, 0 or more; 0 when once or not at all." },
  },
};

/**
 * The judge's answer for a problem with `count` matters: `matters` has one property per matter, named by its number
 * ("1" to count), each required and no other, so the engine refuses an answer that skips or adds one. Without a
 * count, the shape its harness stores, where `matters` names none; `withSchema` sets the one of a call.
 * @param {number} [count]
 */
export function judgeSchema(count) {
  if (count !== undefined && !(Number.isInteger(count) && count >= 1)) throw new Error("A judgement needs at least one matter.");
  const numbers = count === undefined ? [] : Array.from({ length: count }, (_, index) => String(index + 1));
  const matters = count === undefined
    ? { type: "object", description: "One property per matter, named by its number in the message." }
    : {
        type: "object",
        description: "One property per matter, named by its number in the message.",
        required: numbers,
        additionalProperties: false,
        properties: Object.fromEntries(numbers.map((number) => [number, MATTER_MARK])),
      };
  return {
    type: "object",
    required: ["matters", "beyond", "remark"],
    properties: {
      matters,
      beyond: {
        type: "array",
        description: "What the judged work has that is in no matter.",
        items: {
          type: "object",
          required: ["what", "kind"],
          properties: {
            what: { type: "string" },
            kind: { type: "string", enum: ["not-needed", "wrong", "another-way"], description: "not-needed: the work asked did not need it; wrong: it is mistaken or breaks something; another-way: it does a matter another way, as good." },
          },
        },
      },
      remark: { type: "string", description: "Two or three sentences on what the judged work does differently." },
    },
  };
}

/**
 * The judgement a judge's answer gives, its matters as a list in their order, the shape `nearnessOf` and
 * `judgeFlips` read. Throws on what the schema cannot refuse: a missing matter, or a `repeated` below 0.
 * @param {{ matters: Record<string, { has: string, repeated: number }>, beyond: object[], remark: string }} answer
 * @param {number} count  the problem's number of matters
 * @returns {{ matters: { has: string, repeated: number }[], beyond: object[], remark: string }}
 */
export function judgementFrom(answer, count) {
  const matters = Array.from({ length: count }, (_, index) => {
    const mark = answer.matters[String(index + 1)];
    if (mark === undefined) throw new Error(`The judgement has no mark for matter ${index + 1}.`);
    if (!(Number.isInteger(mark.repeated) && mark.repeated >= 0)) throw new Error(`The judgement's repeated for matter ${index + 1} is ${mark.repeated}, not 0 or more.`);
    return { has: mark.has, repeated: mark.repeated };
  });
  return { matters, beyond: answer.beyond, remark: answer.remark };
}

/** The adjuster's answer; its change is what it edited in version/. */
export const ADJUSTER_SCHEMA = {
  type: "object",
  required: ["reason", "expect"],
  properties: {
    reason: { type: "string", description: "What the model does wrong, in which runs you saw it, and why this change should correct it, in general terms." },
    expect: { type: "string", description: "What should change in the next measure." },
    wanted: { type: "string", description: "A change you judge necessary that no file of version/ can express, and why. Leave it out when there is none." },
  },
};

/**
 * A copy of a role's harness that answers with this schema, for one call.
 * @param {object} harness
 * @param {object} schema
 */
export function withSchema(harness, schema) {
  const copy = structuredClone(harness);
  copy.options["structured-output"] = { ...copy.options["structured-output"], schema: JSON.stringify(schema) };
  return copy;
}

const EVIDENCE = 'Where the output has a section "On the board" or "Files", a matter counts only where the board or the files carry it: the answer\'s text is not evidence of work.';

/**
 * The Matter Lister's message, in a folder that `prepareMattersFolder` made.
 * @param {{ problem: string }} input  the problem's text
 */
export function mattersMessage({ problem }) {
  return [
    "The work asked for:",
    problem.trimEnd(),
    "",
    "Two runs of the same model did it: reference-1/output.md and reference-2/output.md (their files are in reference-1/files/ and reference-2/files/).",
    "List the matters of their work, each once, and for each say whether reference-1 has it and whether reference-2 has it. " +
      'Where an output has a section "On the board" or "Files", a part of the work counts only where the board or the files carry it: the answer\'s text is not evidence of work.',
  ].join("\n");
}

/**
 * The judge's message, in a folder that `prepareJudgeFolder` made.
 * @param {{ problem: string, matters: { text: string }[], references: 1 | 2 }} input  `references` is 1 when a
 *   reference run is judged for the ceiling, with only the other in its folder
 */
export function judgeMessage({ problem, matters, references }) {
  const who = references === 1
    ? "One reference did it: reference-1/output.md. Its work has these matters:"
    : "Two references did it: reference-1/output.md and reference-2/output.md. Their work has these matters:";
  return [
    "The work asked for:",
    problem.trimEnd(),
    "",
    who,
    ...matters.map((matter, index) => `${index + 1}. ${matter.text}`),
    "",
    "Judge judged/output.md (its files are in judged/files/). For each matter, by its number, say whether the output has it whole, in part, or not at all, and how many more times than once it has it. " +
      EVIDENCE +
      " Then list what the output has that is in no matter: something not needed, something wrong, or another good way of doing a matter. Then a remark of two or three sentences on what it does differently.",
  ].join("\n");
}

/**
 * The adjuster's first message: the place, the model under training, and the models that made the references of the
 * problems it trains on, each `{name, vendor}`.
 */
export function adjusterFirstMessage({ agent, workflow, model, references }) {
  const names = references.map((reference) => `${reference.name} (${reference.vendor})`).join(" and ");
  return `You are training ${agent}, in its place in the workflow ${workflow}, for the model ${model.name} (${model.vendor}).\nThe reference is ${names}. Start with README.md.`;
}

/**
 * What a measured round tells the adjuster, line by line: whether its change was kept and why, the marks on the
 * problems trained on, the numbers of the problems kept aside (how many, and nothing that tells one), and one sentence
 * when the two sides disagree. `train` and `aside` are `{nearness, best, band, failures, bestFailures}`, `aside` with
 * its `count`, or null when no problem is kept aside; `best` and `bestFailures` are the best version's before the round.
 */
export function roundFindings({ kept, better, confirmed, train, aside }) {
  const mark = (n) => n.toFixed(2);
  const count = (n) => String(Math.round(n * 100) / 100);
  const numbers = (side) => `nearness ${mark(side.nearness)} (the best before it: ${mark(side.best)}; the noise band: ${mark(side.band)}), tool failures ${count(side.failures)} (the best before it: ${count(side.bestFailures)}).`;
  const where = aside ? ", on the problems kept aside" : "";
  const verdict = kept
    ? `Its change was kept: it did better than the best version, beyond the noise${where}, and again on more runs.`
    : better && confirmed === false
      ? "Its change was not kept: it did better at first, but not again on more runs."
      : `Its change was not kept: it did not do better than the best version, beyond the noise${where}.`;
  const lines = [verdict, `Problems trained on: ${numbers(train)}`];
  if (aside) {
    lines.push(`The ${aside.count} ${aside.count === 1 ? "problem" : "problems"} kept aside, which you never see: ${numbers(aside)}`);
    const rose = (side) => side.nearness > side.best;
    if (rose(train) && !rose(aside)) lines.push("It helped the problems you can see and not the ones you cannot: the sign of a change that fits these problems rather than the work.");
    else if (rose(aside) && !rose(train)) lines.push("It helped the problems you cannot see and not the ones you can.");
  }
  return lines;
}

/** The note that calls the adjuster again once round `round` is measured: what `roundFindings` says of it. */
export function adjusterRoundMessage({ round, ...findings }) {
  return [`Round ${round} is measured.`, ...roundFindings(findings), `rounds/${round}/ holds its runs. version/ holds the best version. Make the next change.`].join("\n");
}

/**
 * The judge's answer when it checks a change (design 4.6, item 7): whether the change names a particular problem or
 * its answer, and where, in the change's own words.
 */
export const NAMES_SCHEMA = {
  type: "object",
  required: ["names", "where"],
  properties: {
    names: { type: "boolean", description: "Whether the change names one of the problems, or what one of them asks for or answers, rather than the agent's job." },
    where: { type: "string", description: "The words of the change that do, copied from the change exactly; empty when it names none." },
  },
};

/**
 * The judge's message when it checks a change that the mechanical guard let through: the texts the change adds, and
 * every problem's text, trained on and kept aside.
 * @param {{ change: string[], problems: string[] }} input  the change's added texts; each problem's text, its title first
 */
export function namesMessage({ change, problems }) {
  return [
    "An agent was changed so that it does its job better. The change must stay general: it may name the agent's job, never one of the problems below nor what one of them asks for or answers.",
    "",
    "What the change adds:",
    ...change.map((text) => `<<<\n${text.trim()}\n>>>`),
    "",
    "The problems:",
    ...problems.map((text) => `<<<\n${text.trim()}\n>>>`),
    "",
    "Does the change name one of these problems, or what one of them asks for or answers? Answer names, and in where copy the change's own words that do; where is empty when it names none.",
  ].join("\n");
}

/** Lower-cased words, for finding the judge's `where` in the change. */
const wordsOf = (text) => String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * The sentence the adjuster reads for a change the judge says names a problem. It quotes only the change's own words:
 * the judge's `where` when the change holds it; otherwise the added text that shares the most words with it, so no
 * word of a problem the change does not hold reaches the adjuster.
 * @param {string} where  the judge's answer
 * @param {string[]} change  the texts the change adds
 * @returns {string}
 */
export function namesRefusal(where, change) {
  const flat = (text) => wordsOf(text).join(" ");
  const said = flat(where);
  let quoted = said ? change.flatMap((text) => text.split("\n")).find((line) => flat(line).includes(said)) : undefined;
  if (quoted !== undefined) {
    // The judge's words as the change wrote them: the line's span from its first word to its last.
    const first = wordsOf(where)[0];
    const words = [...quoted.matchAll(/[\p{L}\p{N}]+/gu)];
    const start = words.findIndex((word, index) => word[0].toLowerCase() === first && flat(words.slice(index, index + wordsOf(where).length).map((item) => item[0]).join(" ")) === said);
    if (start >= 0) {
      const last = words[start + wordsOf(where).length - 1];
      quoted = quoted.slice(words[start].index, last.index + last[0].length);
    }
  } else {
    const wanted = new Set(wordsOf(where));
    const lines = change.flatMap((text) => text.split("\n")).filter((line) => line.trim());
    const shared = (line) => wordsOf(line).filter((word) => wanted.has(word)).length;
    quoted = lines.reduce((best, line) => (shared(line) > shared(best) ? line : best), lines[0] ?? "").trim();
  }
  return `Your change names a particular problem or its answer: '${quoted}'. Name the agent's job in its place, never this set's kind of work, one problem or its answer.`;
}

/** Copies a run's output.md and files/ (an empty files/ when it has none) into `to`; nothing else of the run. */
async function copyOutput(from, to) {
  await mkdir(join(to, "files"), { recursive: true });
  await cp(join(from, "output.md"), join(to, "output.md"));
  await cp(join(from, "files"), join(to, "files"), { recursive: true, force: true }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}

/** Empties a role's folder and writes its problem.md. */
async function freshFolder(folder, problem) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "problem.md"), `${problem.trimEnd()}\n`);
}

/**
 * The Matter Lister's folder: problem.md, and the reference's runs 1 and 2 as reference-1/ and reference-2/, in that
 * order, since its answer's in1 and in2 name them.
 * @param {string} folder
 * @param {{ problem: string, references: [string, string] }} input  the two run folders
 */
export async function prepareMattersFolder(folder, { problem, references }) {
  await freshFolder(folder, problem);
  for (const [index, run] of references.entries()) await copyOutput(run, join(folder, `reference-${index + 1}`));
}

/**
 * The judge's folder for one judgement: problem.md, judged/, and the references as reference-1/ (and reference-2/).
 * With two references, their order is drawn for this judgement; with one (a reference run judged for the ceiling),
 * it is the other reference run alone.
 * @param {string} folder
 * @param {{ problem: string, references: string[], judged: string, random?: () => number }} input  run folders
 * @returns {Promise<{ order: string[] }>}  the reference folders as reference-1/, reference-2/
 */
export async function prepareJudgeFolder(folder, { problem, references, judged, random = Math.random }) {
  const order = references.length === 2 && random() >= 0.5 ? [references[1], references[0]] : [...references];
  await freshFolder(folder, problem);
  for (const [index, run] of order.entries()) await copyOutput(run, join(folder, `reference-${index + 1}`));
  await copyOutput(judged, join(folder, "judged"));
  return { order };
}
