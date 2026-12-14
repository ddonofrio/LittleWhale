// What a training takes from the person's earlier trainings instead of measuring it again. A step of round 0 done
// with the same inputs is not done again: for each problem, the reference's two runs and its matters, when the place
// has the same fingerprint (training-store.mjs), the problem the same print, the arrival the same, and the reference
// the same model at the same effort; version 0's runs, as many as the set-up asks for, when besides that the model
// under training, its effort and the training version 0 starts from are the same and the earlier round 0 ended; the
// judgements of the runs taken (the reference's own included), when besides that the judge is the same model at the
// same effort. A step left unfinished gives nothing. For each problem one earlier training gives everything taken:
// the one that spares the most calls, the newest of those. What is taken is copied into the new training's own
// directory and recorded on its sheet (`taken`, below), each part with the training that measured it and when, so
// the sheet stands alone. The trainer then finds those steps done, as it finds them on a resume. See web/README.md.
import { cp, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { readSetFolder } from "./problem-sets.mjs";
import { canonical, listTrainings, problemPrint, readRounds, trainingDir } from "./training-store.mjs";

/** The folders of a run that are its scratch, not its record: the work folder and a board's home. */
const SCRATCH = new Set(["work", "home"]);

const exists = (path) => stat(path).then(() => true, (error) => (error.code === "ENOENT" ? false : Promise.reject(error)));
const allExist = async (paths) => (await Promise.all(paths.map(exists))).every(Boolean);
const mtimeOf = async (path) => (await stat(path)).mtime.toISOString();

/** Whether two models of sheets are one model at one effort. */
export const sameModel = (a, b) => Boolean(a && b) && a.key === b.key && (a.effort ?? null) === (b.effort ?? null);

/**
 * What a training would take, by problem folder: `{source, reference, ceiling, runs, judgements}`, where `source` is
 * the id of the training copied from, and each part null or `{id, name, at}` (the training that measured it, its name,
 * when), `runs` and `judgements` with the `count` of version 0's runs. A problem with nothing to take is left out.
 * @param {string} home
 * @param {{ id?: string | null, fingerprint: string, setup: object, startedFrom: string | null, arrives: object,
 *   prints: Map<string, string>, root?: string }} wanted  the training's own id (never a source), its place's
 *   fingerprint, set-up, the training its version 0 starts from, how its problems arrive, and each problem's print
 */
export async function takenFor(home, { id = null, fingerprint, setup, startedFrom, arrives, prints, root = SOURCE_ROOT }) {
  const taken = {};
  const saves = new Map();
  if (!prints.size || !setup.models?.reference) return taken;
  const sources = (await listTrainings(home, root)).filter(
    (source) =>
      !source.builtin &&
      source.id !== id &&
      source.base?.fingerprint === fingerprint &&
      source.setup.workflowId === setup.workflowId &&
      source.setup.nodeId === setup.nodeId &&
      source.setup.agentId === setup.agentId &&
      sameModel(source.setup.models.reference, setup.models.reference),
  );
  for (const source of sources) {
    const dir = trainingDir(home, source.id);
    const frozen = await readSetFolder(join(dir, "problems"));
    if (frozen.problem || canonical(frozen.arrives) !== canonical(arrives)) continue;
    const zero = (await readRounds(home, source.id))[0] ?? null;
    for (const [problemDir, print] of prints) {
      const problem = frozen.problems.find((each) => each.dir === problemDir);
      if (!problem || (await problemPrint(problem)) !== print) continue;
      const offer = await offerOf({ source, dir, problemDir, zero, setup, startedFrom });
      if (offer && offer.saves > (saves.get(problemDir) ?? 0)) {
        saves.set(problemDir, offer.saves);
        taken[problemDir] = offer.taken;
      }
    }
  }
  return Object.fromEntries(Object.entries(taken).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What one earlier training gives for one problem, and how many calls that spares; null when it gives nothing. */
async function offerOf({ source, dir, problemDir, zero, setup, startedFrom }) {
  const reference = join(dir, "reference", problemDir);
  if (!(await allExist([join(reference, "matters.json"), join(reference, "1", "stats.json"), join(reference, "2", "stats.json")]))) return null;
  const own = source.taken?.[problemDir] ?? {};
  const self = (at) => ({ id: source.id, name: source.name, at });
  const judge = sameModel(source.setup.models.judge, setup.models.judge);
  const ceiling = judge && (await allExist([join(reference, "1", "judgements.json"), join(reference, "2", "judgements.json")]));
  let count = 0;
  if (zero && sameModel(source.setup.models.trained, setup.models.trained) && (source.startedFrom ?? null) === (startedFrom ?? null)) {
    while (count < setup.runs && (await allExist([join(dir, "runs", "0", problemDir, String(count + 1), "stats.json")]))) count += 1;
  }
  const kept = (part) => (own[part] && own[part].count >= count ? { ...own[part], count } : { ...self(zero.endedAt), count });
  return {
    saves: 3 + (ceiling ? 2 : 0) + count + (judge ? 2 * count : 0),
    taken: {
      source: source.id,
      reference: own.reference ?? self(await mtimeOf(join(reference, "matters.json"))),
      ceiling: ceiling ? (own.ceiling ?? self(await mtimeOf(join(reference, "2", "judgements.json")))) : null,
      runs: count ? kept("runs") : null,
      judgements: count && judge ? kept("judgements") : null,
    },
  };
}

/**
 * Copies what a training takes (`takenFor`) into its directory: the reference's runs and matters, and version 0's
 * runs, each without its scratch folders, and without its judgements when they are not taken. A run is copied whole
 * or not at all; one already there is left, so copying again after a stop finishes the copy.
 * @param {string} home
 * @param {string} id  the training that takes
 * @param {object} taken
 */
export async function takeInto(home, id, taken) {
  const to = trainingDir(home, id);
  for (const [problemDir, part] of Object.entries(taken ?? {})) {
    const from = trainingDir(home, part.source);
    for (const index of ["1", "2"]) await copyRun(join(from, "reference", problemDir, index), join(to, "reference", problemDir, index), Boolean(part.ceiling));
    const matters = join(to, "reference", problemDir, "matters.json");
    if (!(await exists(matters))) await cp(join(from, "reference", problemDir, "matters.json"), matters);
    for (let index = 1; index <= (part.runs?.count ?? 0); index += 1) {
      await copyRun(join(from, "runs", "0", problemDir, String(index)), join(to, "runs", "0", problemDir, String(index)), Boolean(part.judgements));
    }
  }
}

/** One run's folder copied whole, through a folder beside: its record, its judgements only when `judged`. */
async function copyRun(from, to, judged) {
  if (await exists(join(to, "stats.json"))) return;
  const ready = `${to}.taking`;
  await rm(ready, { recursive: true, force: true });
  await rm(to, { recursive: true, force: true });
  await mkdir(dirname(to), { recursive: true });
  const keep = (path) => {
    const [top = ""] = relative(from, path).split(sep);
    return !SCRATCH.has(top) && (judged || top !== "judgements.json");
  };
  await cp(from, ready, { recursive: true, filter: keep, verbatimSymlinks: true });
  await rename(ready, to);
}
