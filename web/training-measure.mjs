// Agent training's measure, as pure functions: how near one output is to the reference, from the judge's classes;
// how many times a run's use of tools failed, from its trace; the noise pooled from repeated runs; the band two marks
// must clear before their difference counts; whether one version is better than another, nearness first and tool
// failures second, held to an anchor; and whether the best version's gain holds in the closing measure. No file, no
// network, no clock: the trainer gives every number and every trace.
import repeatedCalls from "../engine/features/repeated-calls/feature.mjs";
import { callKey, isWorkspaceTool, READS_ONLY, wildcard } from "../engine/features/repeated-calls/rules.mjs";
import { failureKind } from "../engine/features/model-request-retry/rule.mjs";
import { BREAKER_CODE } from "../engine/features/malformed-call-breaker/rule.mjs";
import { healedNote, renamedNote } from "../engine/features/tool-call-repair/rules.mjs";
import { promotedNote } from "../engine/features/text-tool-calls/rules.mjs";
import { SHELLS } from "../engine/tools/shell/family.mjs";

/** What each class of the judge's `has` covers of a matter. */
export const COVERS = { whole: 1, part: 0.5, none: 0 };

/** The kinds of what an output has beyond the matters that count as extra; `another-way` counts nothing. */
export const EXTRA_KINDS = ["not-needed", "wrong"];

/** LittleWhale's default tools meant to repeat (`repeated-calls.repeatIgnore`), which a sheet copies when Train is pressed. */
export const DEFAULT_REPEAT_IGNORE = Object.freeze([...repeatedCalls.options.find((option) => option.id === "repeatIgnore").presets.littlewhale]);

/**
 * The weight of one matter: 1 when both reference runs have it, 0.5 when only one does.
 * @param {{ in1: boolean, in2: boolean }} matter
 * @returns {number}
 */
export function matterWeight(matter) {
  return matter.in1 && matter.in2 ? 1 : 0.5;
}

/**
 * How near one judged output is to the reference.
 * @param {{ matters: { has: "whole" | "part" | "none", repeated: number }[], beyond: { kind: string }[] }} judgement
 * @param {{ in1: boolean, in2: boolean }[]} matters  the problem's frozen list, in the judgement's order
 * @returns {{ coverage: number, extra: number, excess: number, nearness: number }}  nearness between 0 and 1
 */
export function nearnessOf(judgement, matters) {
  if (matters.length === 0) throw new Error("A judgement needs a list of matters, and this problem has no matter.");
  if (judgement.matters.length !== matters.length) {
    throw new Error(`The judgement has ${judgement.matters.length} matter${judgement.matters.length === 1 ? "" : "s"} and the list has ${matters.length}.`);
  }
  let weight = 0;
  let covered = 0;
  let extra = 0;
  matters.forEach((matter, index) => {
    const w = matterWeight(matter);
    weight += w;
    covered += w * COVERS[judgement.matters[index].has];
    extra += judgement.matters[index].repeated;
  });
  extra += judgement.beyond.filter((item) => EXTRA_KINDS.includes(item.kind)).length;
  const coverage = covered / weight;
  const excess = extra / weight;
  return { coverage, extra, excess, nearness: coverage / (1 + excess) };
}

/**
 * The judge's flips: the share of matters whose class (`has`, or `repeated` above zero) differs between the two
 * judgements of one run, over every run judged twice.
 * @param {Array<[object, object]>} pairs  the two judgements of each run
 * @returns {number}  0 when there is no matter
 */
export function judgeFlips(pairs) {
  let matters = 0;
  let flips = 0;
  for (const [first, second] of pairs) {
    first.matters.forEach((one, index) => {
      const other = second.matters[index];
      matters += 1;
      if (one.has !== other.has || one.repeated > 0 !== other.repeated > 0) flips += 1;
    });
  }
  return matters === 0 ? 0 : flips / matters;
}

/** The text of a tool result as the model read it. */
function resultText(message) {
  return (message?.content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");
}

/** The exit-status line the shell family puts last on a command that ran and exited with a status other than zero. */
const NONZERO_EXIT = /\n?\[exit code: -?[1-9]\d*\]$/;

/** Whether a result is a shell command that ran to its end with a status other than zero: what it found, not a misuse. */
function finishedCommand(tool, message) {
  return Object.hasOwn(SHELLS, tool) && NONZERO_EXIT.test(resultText(message));
}

/** The arguments of a call as an object to compare, or the raw text when they are not JSON. */
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Arguments that are not JSON are compared as the text the model wrote.
    return text;
  }
}

/** How a turn that ended in an error counts: one failure of its kind, or none (the provider's own, which is not the run's). */
function turnEndKind(failure) {
  if (failure?.code === BREAKER_CODE) return "breaker";
  const kind = failureKind(failure ?? {});
  return kind === "overflow" || kind === "bad-request" ? kind : null;
}

/**
 * The tool failures of one run, from its trace (every session of the node: the trained agent and its helpers):
 * 1. every result marked as an error, except a shell command that ran and exited with a status other than zero;
 * 2. every call identical to an earlier call of the same session that succeeded (same tool, arguments equal with
 *    keys in any order), except the tools meant to repeat; new work in the folder makes an earlier result of a
 *    workspace tool stale, as `repeated-calls` holds it, so a test run again after an edit is not a repeat;
 * 3. a turn ended by the malformed-call breaker, a context overflow, or a request the provider refused as malformed.
 * A call the harness repaired before it ran shows in the trace as repaired, and is not a failure.
 * @param {{ sessionId: string, type: string, data: object }[]} events  the node's `trace.jsonl`, in order
 * @param {{ repeatIgnore: string[] }} options  the sheet's tools meant to repeat, `*` a wildcard
 * @returns {{ sessionId: string, tool: string | null, arguments: string | null, error: string | null, kind: "error" | "repeat" | "breaker" | "overflow" | "bad-request" }[]}
 */
export function failuresOf(events, { repeatIgnore }) {
  const ignore = repeatIgnore.map(wildcard);
  const ignored = (tool) => ignore.some((pattern) => pattern.test(tool));
  const sessions = new Map();
  const sessionOf = (id) => {
    if (!sessions.has(id)) sessions.set(id, { calls: new Map(), successes: new Map(), workRan: new Set(), novel: 0 });
    return sessions.get(id);
  };
  const failures = [];
  for (const { sessionId, type, data } of events) {
    if (type === "tool/call") {
      sessionOf(sessionId).calls.set(data.callId, { tool: data.name, text: data.arguments });
    } else if (type === "tool/result") {
      const session = sessionOf(sessionId);
      const id = data.message?.toolCallId ?? data.message?.source?.callId;
      const called = session.calls.get(id);
      if (!called) continue;
      const { tool, text } = called;
      const failed = Boolean(data.message?.isError) && !finishedCommand(tool, data.message);
      const key = callKey(tool, parsed(text));
      if (failed) {
        failures.push({ sessionId, tool, arguments: text, error: resultText(data.message) || data.error?.reason || null, kind: "error" });
      } else if (!ignored(tool)) {
        const earlier = session.successes.get(key);
        if (earlier && (!isWorkspaceTool(tool) || earlier.novelAt === session.novel)) {
          failures.push({ sessionId, tool, arguments: text, error: null, kind: "repeat" });
        }
      }
      if (ignored(tool)) continue;
      if (isWorkspaceTool(tool) && !READS_ONLY.has(tool) && !session.workRan.has(key)) {
        session.workRan.add(key);
        session.novel += 1;
      }
      if (!failed) session.successes.set(key, { novelAt: session.novel });
    } else if (type === "turn/end" && data.reason?.kind === "error") {
      const kind = turnEndKind(data.reason.error);
      if (kind) failures.push({ sessionId, tool: null, arguments: null, error: data.reason.error?.message ?? null, kind });
    }
  }
  return failures;
}

/** A text matched as written, in a regular expression. */
function escaped(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The fixed beginning of a notice whose varying part is marked by a NUL in `sample`. */
function beginning(sample) {
  return escaped(sample.split("\u0000")[0]);
}

/**
 * The notices of a call the harness repaired or promoted from text, each with how many calls it stands for; the
 * patterns are built from the engine's own notices, so they follow its wording.
 */
const REPAIR_NOTICES = (() => {
  const plural = promotedNote(["x", "y"], "");
  const [before, after] = plural.slice(0, plural.indexOf(" as text") + " as text".length).split("2");
  return [
    { pattern: new RegExp(`^${beginning(healedNote("\u0000", ""))}`), calls: () => 1 },
    { pattern: new RegExp(`^${beginning(renamedNote("\u0000", ""))}`), calls: () => 1 },
    { pattern: new RegExp(`^${escaped(promotedNote(["x"], "").split(" as text")[0])} as text`), calls: () => 1 },
    { pattern: new RegExp(`^${escaped(before)}(\\d+)${escaped(after)}`), calls: (match) => Number(match[1]) },
  ];
})();

/**
 * How many calls a run's notices say were repaired or promoted from text before they ran: shown beside the
 * failures, never counted among them. A notice that promoted several calls counts each.
 * @param {string[]} notices
 * @returns {number}
 */
export function repairsOf(notices) {
  let count = 0;
  for (const text of notices) {
    for (const { pattern, calls } of REPAIR_NOTICES) {
      const match = pattern.exec(String(text));
      if (match) {
        count += calls(match);
        break;
      }
    }
  }
  return count;
}

/** The mean of numbers. */
function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * The mark of one side: the mean over its problems of the mean over their runs, for nearness and for failures,
 * and the variance of that mean for a noise of 1 (`Σ 1/n_i / P²`, which is `1/(r·P)` with r runs of each problem).
 * @param {{ nearness: number[], failures: number[] }[]} problems  each problem's runs
 * @returns {{ nearness: number, failures: number, problems: number, varianceUnit: number }}
 */
export function markOf(problems) {
  if (problems.length === 0) throw new Error("A mark needs at least one problem.");
  if (problems.some((problem) => problem.nearness.length === 0)) throw new Error("A mark needs at least one run of each problem.");
  const count = problems.length;
  return {
    nearness: mean(problems.map((problem) => mean(problem.nearness))),
    failures: mean(problems.map((problem) => mean(problem.failures))),
    problems: count,
    varianceUnit: problems.reduce((sum, problem) => sum + 1 / problem.nearness.length, 0) / (count * count),
  };
}

/**
 * The pooled standard deviation of single marks within groups (one group per version and problem):
 * `σ² = Σ (x − x̄)² / Σ (n − 1)`.
 * @param {number[][]} groups
 * @returns {{ sigma: number, df: number }}  sigma 0 when no group has two marks
 */
export function pooledNoise(groups) {
  let squares = 0;
  let df = 0;
  for (const group of groups) {
    if (group.length < 2) continue;
    const centre = mean(group);
    squares += group.reduce((sum, value) => sum + (value - centre) ** 2, 0);
    df += group.length - 1;
  }
  return { sigma: df === 0 ? 0 : Math.sqrt(squares / df), df };
}

/** ln Γ(x), by Lanczos' series (g = 7, nine terms). */
function logGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let sum = c[0];
  for (let i = 1; i < 9; i += 1) sum += c[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** The continued fraction of the incomplete beta function (modified Lentz). */
function betaFraction(a, b, x) {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 10000; m += 1) {
    const m2 = 2 * m;
    for (const term of [(m * (b - m) * x) / ((a + m2 - 1) * (a + m2)), (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1))]) {
      d = 1 + term * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + term / c;
      if (Math.abs(c) < tiny) c = tiny;
      h *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-15) break;
  }
  return h;
}

/** The regularized incomplete beta function I_x(a, b). */
function incompleteBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (front * betaFraction(a, b, x)) / a : 1 - (front * betaFraction(b, a, 1 - x)) / b;
}

/** The distribution function of Student's law with `df` degrees of freedom. */
function studentCdf(t, df) {
  const tail = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? 1 - tail : tail;
}

/**
 * The quantile of Student's law: the t below which a share `p` of it lies.
 * @param {number} p  between 0 and 1
 * @param {number} df  degrees of freedom, above 0
 * @returns {number}
 */
export function studentQuantile(p, df) {
  if (!(p > 0 && p < 1)) throw new Error("A quantile needs a share between 0 and 1.");
  if (!(df > 0) || !Number.isFinite(df)) throw new Error("A quantile of Student's law needs degrees of freedom above 0.");
  if (p === 0.5) return 0;
  if (p < 0.5) return -studentQuantile(1 - p, df);
  let low = 0;
  let high = 1;
  while (studentCdf(high, df) < p) high *= 2;
  for (let i = 0; i < 200 && high - low > 1e-12; i += 1) {
    const middle = (low + high) / 2;
    if (studentCdf(middle, df) < p) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * How far apart two marks of one side must be before their difference is more than noise, at the certainty set:
 * `t_c · σ · √(u_a + u_b)`, with `t_c` Student's two-sided quantile at `(1 + c) / 2` with the pool's degrees of
 * freedom, and `u` each mark's `varianceUnit` (`√(2 / (r·P))` with r runs of each of P problems on both sides).
 * With one run per problem the noise cannot be measured, and the band is 0.
 * @param {{ sigma: number, df: number }} noise
 * @param {number} certainty  between 0 and 1, 0.5 for 50%
 * @param {{ varianceUnit: number }} a
 * @param {{ varianceUnit: number }} b
 * @returns {number}
 */
export function band(noise, certainty, a, b) {
  if (noise.df <= 0 || noise.sigma === 0) return 0;
  return studentQuantile((1 + certainty) / 2, noise.df) * noise.sigma * Math.sqrt(a.varianceUnit + b.varianceUnit);
}

/**
 * Whether version `v` is better than version `b`, on the side that decides, with `a` the anchor (the version that
 * last won on nearness). Nearness first: beyond its band, it decides. Within it, fewer failures beyond their band
 * win, when v's nearness is also within the band of the anchor's, so that wins on failures cannot add up their small
 * losses of nearness.
 * @param {{ nearness: number, failures: number, varianceUnit: number }} v
 * @param {{ nearness: number, failures: number, varianceUnit: number }} b
 * @param {{ nearness: number, failures: number, varianceUnit: number }} a
 * @param {{ noiseN: { sigma: number, df: number }, noiseF: { sigma: number, df: number }, certainty: number }} settings
 * @returns {{ better: boolean, on: "nearness" | "failures" | null }}
 */
export function better(v, b, a, { noiseN, noiseF, certainty }) {
  const bandN = band(noiseN, certainty, v, b);
  const d = v.nearness - b.nearness;
  if (d > bandN) return { better: true, on: "nearness" };
  if (d < -bandN) return { better: false, on: null };
  const fewer = b.failures - v.failures > band(noiseF, certainty, v, b);
  const nearAnchor = a.nearness - v.nearness <= band(noiseN, certainty, a, v);
  return fewer && nearAnchor ? { better: true, on: "failures" } : { better: false, on: null };
}

/**
 * The anchor after a comparison: the version compared when it won on nearness, else the anchor as it was.
 * @template T
 * @param {{ better: boolean, on: string | null }} result  what `better` answered
 * @param {T} version
 * @param {T} anchor
 * @returns {T}
 */
export function anchorAfter(result, version, anchor) {
  return result.better && result.on === "nearness" ? version : anchor;
}

/**
 * The side that decides: the problems kept aside when there is one; otherwise those trained on, and then a gain
 * cannot be told from the case learnt.
 * @param {{ side: "train" | "aside" | "out" }[]} problems
 * @returns {{ side: "aside" | "train", keptAside: boolean }}
 */
export function decidingSide(problems) {
  const keptAside = problems.some((problem) => problem.side === "aside");
  return { side: keptAside ? "aside" : "train", keptAside };
}

/**
 * The closing decision, on fresh runs of version 0 and of the best on the side that decides: the gain is shown, and
 * the version applies, when `better(best, 0, 0)` holds. A best that is version 0 is no gain.
 * @param {object} input
 * @param {number} input.bestVersion
 * @param {{ nearness: number, failures: number, varianceUnit: number }} [input.best]  the best's fresh mark
 * @param {{ nearness: number, failures: number, varianceUnit: number }} [input.zero]  version 0's fresh mark
 * @param {{ sigma: number, df: number }} [input.noiseN]
 * @param {{ sigma: number, df: number }} [input.noiseF]
 * @param {number} [input.certainty]
 * @returns {{ applied: boolean, gain: number, on: "nearness" | "failures" | null }}
 */
export function closingDecision({ bestVersion, best, zero, noiseN, noiseF, certainty }) {
  if (bestVersion === 0) return { applied: false, gain: 0, on: null };
  const result = better(best, zero, zero, { noiseN, noiseF, certainty });
  return { applied: result.better, gain: best.nearness - zero.nearness, on: result.on };
}

/**
 * Whether a round shows a case learnt: the gap between the marks of the problems trained on and of those kept aside
 * has grown, since round 0, beyond the band.
 * @param {{ train: { nearness: number }, aside: { nearness: number } }} round
 * @param {{ train: { nearness: number }, aside: { nearness: number } }} start  round 0's marks
 * @param {number} limit  the band
 * @returns {boolean}
 */
export function caseLearnt(round, start, limit) {
  return round.train.nearness - round.aside.nearness - (start.train.nearness - start.aside.nearness) > limit;
}
