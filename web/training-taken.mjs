// What a training takes instead of measuring it again, problem by problem. The reference (its two runs and its
// matters) comes from the reference library (training-references.mjs): unless the person chose to measure again, the
// person's own entry for the workflow and problem when it matches, else LittleWhale's own when it matches, else none
// and the reference is measured; an entry matches when the print of what the reference read in the place
// (training-store.mjs `readingPrintOf`), the problem's print and its arrival are the same, whatever the engine's
// harness options and whatever reference model the set-up names. Version 0's runs and the judgements come from the
// person's earlier trainings, only when the reference is taken: version 0's runs, as many as the set-up asks for, when
// the earlier training had the same place (its whole fingerprint), the same agent, the same model under training at the
// same effort, started from the same training, played the person the same way (the same answer and the same number of
// questions answered: `samePerson`), ended its round 0, and used the same matters for the problem; their
// judgements when besides that the judge is the same model and ran at the same effort (the sheet's `efforts`, the
// effort the trainer runs it at, not the set-up's); the judgements of the reference's runs
// when besides that its reference runs had the same outputs. For each problem one earlier training gives them: the one
// that spares the most calls, the newest of those. What is taken is copied into the new training's own directory and
// recorded on its sheet (`taken`, below), so the sheet stands alone. The trainer then finds those steps done, as it
// finds them on a resume. See web/README.md.
import { cp, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { readSetFolder } from "./problem-sets.mjs";
import { builtinReferencesDir, copyReference, entryPath, ownReferencesDir, readReference, referenceFor } from "./training-references.mjs";
import { canonical, listTrainings, problemPrint, readRounds, trainingDir } from "./training-store.mjs";

/** The folders of a run that are its scratch, not its record: the work folder and a board's home. */
const SCRATCH = new Set(["work", "home"]);

const exists = (path) => stat(path).then(() => true, (error) => (error.code === "ENOENT" ? false : Promise.reject(error)));
const allExist = async (paths) => (await Promise.all(paths.map(exists))).every(Boolean);
const mtimeOf = async (path) => (await stat(path)).mtime.toISOString();
const textOf = (path) => readFile(path, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));

/** Whether two models of sheets are one model at one effort. */
export const sameModel = (a, b) => Boolean(a && b) && a.key === b.key && (a.effort ?? null) === (b.effort ?? null);

/**
 * Whether an earlier training's judge is this one's: the same model, run at the same effort. The effort is the one the
 * judge ran at, on the earlier training's sheet (`efforts`), against the one this training's judge runs at.
 */
const sameJudge = (source, setup, efforts) => Boolean(source.setup.models.judge && setup.models.judge) && source.setup.models.judge.key === setup.models.judge.key && source.efforts?.judge === efforts.judge;

/**
 * Whether two set-ups play the person the same way: the same answer to a question and the same number of questions of
 * a run answered. A run of version 0 depends on both; a reference does not.
 */
export const samePerson = (a, b) => a.answer === b.answer && a.answered === b.answered;

/** The library's folder of an entry taken. */
const libraryOf = (library, home, root) => (library === "own" ? ownReferencesDir(home) : builtinReferencesDir(root));

/**
 * What a training would take, by problem folder, for every problem it runs: `{name, reference, measure, source,
 * ceiling, runs, judgements}`. `reference` is the library entry taken, `{library, entry, by, at}` (`own` or
 * `littlewhale`, its path in that library, the model that made it, when), or null with `measure`, why the reference is
 * measured: `again`, `none`, `texts` or `problem` (training-references.mjs `referenceFor`). `source` is the earlier
 * training version 0's runs and the judgements are copied from, and each of `ceiling`, `runs`, `judgements` null or
 * `{id, name, at}` (the training that measured it, its name, when), `runs` and `judgements` with their `count`.
 * @param {string} home
 * @param {{ id?: string | null, fingerprint: string, reading: string, setup: object, efforts: { judge: string | null },
 *   startedFrom: string | null, arrives: object, problems: { dir: string, name: string, print: string }[],
 *   again?: boolean, root?: string }} wanted
 *   the training's own id (never a source), its place's fingerprint and reading print, its set-up, the effort its
 *   roles run at (trainer.mjs `roleEfforts`), the training its version 0 starts from, how its problems arrive, and
 *   each problem it runs with its print
 */
export async function takenFor(home, { id = null, fingerprint, reading, setup, efforts, startedFrom, arrives, problems, again = false, root = SOURCE_ROOT }) {
  const taken = {};
  const entries = new Map();
  for (const problem of problems) {
    const part = { name: problem.name, reference: null, measure: null, source: null, ceiling: null, runs: null, judgements: null };
    taken[problem.dir] = part;
    if (again) {
      part.measure = "again";
      continue;
    }
    const found = await referenceFor(home, { workflowId: setup.workflowId, problemSet: setup.problemSet, problem: problem.dir, print: problem.print, arrives, reading }, root);
    if (!found.entry) {
      part.measure = found.measure;
      continue;
    }
    const { library, dir, record, matters } = found.entry;
    part.reference = { library, entry: entryPath(dir, libraryOf(library, home, root)), by: record.madeBy, at: record.measuredAt };
    entries.set(problem.dir, { dir, matters });
  }
  if (!entries.size) return sorted(taken);
  const sources = (await listTrainings(home, root)).filter(
    (source) =>
      !source.builtin &&
      source.id !== id &&
      source.base?.fingerprint === fingerprint &&
      source.setup.workflowId === setup.workflowId &&
      source.setup.nodeId === setup.nodeId &&
      source.setup.agentId === setup.agentId,
  );
  const saves = new Map();
  for (const source of sources) {
    const dir = trainingDir(home, source.id);
    const frozen = await readSetFolder(join(dir, "problems"));
    if (frozen.problem || canonical(frozen.arrives) !== canonical(arrives)) continue;
    const zero = (await readRounds(home, source.id))[0] ?? null;
    for (const problem of problems) {
      const entry = entries.get(problem.dir);
      if (!entry) continue;
      const held = frozen.problems.find((each) => each.dir === problem.dir);
      if (!held || (await problemPrint(held)) !== problem.print) continue;
      const offer = await offerOf({ source, dir, problemDir: problem.dir, zero, setup, efforts, startedFrom, entry });
      if (offer && offer.saves > (saves.get(problem.dir) ?? 0)) {
        saves.set(problem.dir, offer.saves);
        Object.assign(taken[problem.dir], offer.taken);
      }
    }
  }
  return sorted(taken);
}

const sorted = (taken) => Object.fromEntries(Object.entries(taken).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * What one earlier training gives for one problem whose reference is taken from the library, and how many calls that
 * spares; null when it gives nothing. Its matters for the problem must be the entry's: a run was judged against them.
 */
async function offerOf({ source, dir, problemDir, zero, setup, efforts, startedFrom, entry }) {
  const reference = join(dir, "reference", problemDir);
  const matters = await textOf(join(reference, "matters.json"));
  if (matters === null || canonical(JSON.parse(matters)) !== canonical(entry.matters)) return null;
  const own = source.taken?.[problemDir] ?? {};
  const self = (at) => ({ id: source.id, name: source.name, at });
  const judge = sameJudge(source, setup, efforts);
  let ceiling = judge && (await allExist([join(reference, "1", "judgements.json"), join(reference, "2", "judgements.json")]));
  for (const run of ["1", "2"]) if (ceiling && (await textOf(join(reference, run, "output.md"))) !== (await textOf(join(entry.dir, run, "output.md")))) ceiling = false;
  let count = 0;
  if (zero && sameModel(source.setup.models.trained, setup.models.trained) && (source.startedFrom ?? null) === (startedFrom ?? null) && samePerson(source.setup, setup)) {
    while (count < setup.runs && (await allExist([join(dir, "runs", "0", problemDir, String(count + 1), "stats.json")]))) count += 1;
  }
  const saves = (ceiling ? 2 : 0) + count + (judge ? 2 * count : 0);
  if (!saves) return null;
  const kept = (part) => (own[part] && own[part].count >= count ? { ...own[part], count } : { ...self(zero.endedAt), count });
  return {
    saves,
    taken: {
      source: source.id,
      ceiling: ceiling ? (own.ceiling ?? self(await mtimeOf(join(reference, "2", "judgements.json")))) : null,
      runs: count ? kept("runs") : null,
      judgements: count && judge ? kept("judgements") : null,
    },
  };
}

/**
 * Copies what a training takes (`takenFor`) into its directory: each library entry taken into reference/<problem>/,
 * refused when the entry changed since `takenFor` read it; the judgements of the reference's runs; version 0's runs,
 * each without its scratch folders, and without its judgements when they are not taken. A run is copied whole or not at
 * all; one already there is left, so copying again after a stop finishes the copy.
 * @param {string} home
 * @param {string} id  the training that takes
 * @param {object} taken
 */
export async function takeInto(home, id, taken, root = SOURCE_ROOT) {
  const to = trainingDir(home, id);
  for (const [problemDir, part] of Object.entries(taken ?? {})) {
    if (!part.reference) continue;
    const target = join(to, "reference", problemDir);
    if (!(await exists(join(target, "matters.json")))) {
      const entry = await readReference(join(libraryOf(part.reference.library, home, root), ...part.reference.entry.split("/")));
      if (!entry.record || entry.record.measuredAt !== part.reference.at) throw new Error(`the reference of ${part.name} in the library changed since Train was pressed: train again`);
      await copyReference(entry.dir, target);
    }
    if (!part.source) continue;
    const from = trainingDir(home, part.source);
    if (part.ceiling) {
      for (const index of ["1", "2"]) {
        const judged = join(target, index, "judgements.json");
        if (!(await exists(judged))) await cp(join(from, "reference", problemDir, index, "judgements.json"), judged);
      }
    }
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
