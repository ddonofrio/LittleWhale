// Which runs of a batch had strict tools from the first request to the last: every request that offers tools declares each
// of them strict, and none was refused with a 400, after which LittleWhale goes on without. The others can be left out of
// the looks with --leave-out. Since 1ffb2708 LittleWhale declares the tools of the requests made beside an agent's loop
// strict too, so a batch recorded from that commit on needs no --aside. An earlier LittleWhale declared none of its
// planner's tools strict: a run of it with a planner is strict only once the planner is set aside with --aside planner.

import { optionsOf } from "./options.mjs";
import { openBatch, parametersOf, runScript, writeJson } from "./records.mjs";

/** Why a run is not strict, as a list that is empty when it is. */
function reasonsOf({ offering, strict, refused }) {
  if (!offering) return ["no request offers tools"];
  return [
    ...(strict < offering ? [`${offering - strict} of ${offering} requests that offer tools do not declare every tool strict`] : []),
    ...(refused ? [`${refused} replies with status 400`] : []),
  ];
}

/**
 * A run by its requests. A reply that is no 200 is named with its status; one that never came has none. The tools of the
 * agents `aside`, as the run's index names them, are not asked to be strict; a 400 counts whoever was refused.
 */
export function strictnessOf(run, aside = []) {
  const offers = run.requests.filter(({ body }) => Array.isArray(body.tools) && body.tools.length);
  const offering = offers.filter(({ agent }) => !aside.includes(agent));
  const isStrict = ({ body }) => body.tools.every((tool) => tool?.function?.strict === true);
  const counts = { requests: run.requests.length, aside: offers.length - offering.length, offering: offering.length, strict: offering.filter(isStrict).length, refused: run.requests.filter(({ status }) => status === 400).length };
  const reasons = reasonsOf(counts);
  return {
    run: run.name, ...counts, strict_run: !reasons.length, not_strict: offering.filter((request) => !isStrict(request)).map(({ n }) => n),
    other_statuses: run.requests.filter(({ status }) => status !== 200).map(({ n, status }) => ({ request: n, status: status ?? "no answer" })), reasons,
  };
}

/** The runs, the names of the strict ones, and the others each with its reason. */
export function strictRuns(runs, aside) {
  const all = runs.map((run) => strictnessOf(run, aside));
  return {
    runs: all.map(({ reasons, ...one }) => one), strict: all.filter((one) => one.strict_run).map(({ run }) => run),
    left_out: all.filter((one) => !one.strict_run).map(({ run, reasons }) => ({ run, reason: reasons.join("; ") })),
  };
}

await runScript(import.meta.url, "[--aside <agent>,...] [--write <leave-out file>] <batch>", 1, (...args) => {
  const { rest, options } = optionsOf(args, ["write", "aside"]);
  const { places } = parametersOf(rest, {});
  if (places.length !== 1) throw new Error("Give one batch");
  const result = strictRuns(openBatch(places[0]), options.aside?.split(","));
  if (options.write) writeJson(options.write, { left_out: result.left_out.map(({ run }) => run), reasons: Object.fromEntries(result.left_out.map(({ run, reason }) => [run, reason])) });
  console.log(JSON.stringify(result, null, 2));
});
