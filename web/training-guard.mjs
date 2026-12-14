// The guard of Agent training: a change to an agent may name the agent's job in its place, never the set's kind of
// work, one problem, or its answer, because the kept version applies to all the agent's work with that model. Pure:
// the trainer gives it the texts and reads no file here.
//
// Words are runs of letters and digits, lower-cased, with accents taken off. The general vocabulary is the texts the
// trainer passes as `general` (the place's own texts, the adjuster's, and the repository's prompts, tools and guide);
// no word list is added. Everything else of a problem's material, and of the set's kind, is particular:
//   a word     in the material of any problem, or in the kind, and nowhere in the general texts. It is also found
//              written in pieces: two or three words in a row, or a run of single letters, that join into one
//              across spaces or one hyphen.
//   a phrase   six words in a row in the change and in one text of the material or the kind, and not in the general
//              texts. Overlapping phrases are quoted as one run.
// A flag quotes the change's own words, as the change wrote them, and never says which problem they came from.

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const PHRASE = 6;
const JOINED = 3;
const PIECE = /^(?: +| *- *)$/;

/** The sentence the adjuster reads for a change the guard flagged, or null when nothing was flagged. */
export function refusal(flags) {
  if (!flags.length) return null;
  const quoted = flags.map((flag) => `'${flag.words}'`).join(", ");
  return `Your change names something particular to the problems: ${quoted}. Name the agent's job in its place, never this set's kind of work, one problem or its answer.`;
}

/**
 * What `after` adds to `before`: each run of lines in a row that `before` does not hold, as one text joined by its line
 * breaks, so a phrase is found across them. A run of blank lines only is left out.
 */
export function addedLines(before, after) {
  const kept = new Map();
  for (const line of String(before ?? "").split("\n")) kept.set(line, (kept.get(line) ?? 0) + 1);
  const added = [];
  let run = [];
  const close = () => {
    if (run.some((line) => line.trim())) added.push(run.join("\n").trim());
    run = [];
  };
  for (const line of String(after ?? "").split("\n")) {
    const left = kept.get(line) ?? 0;
    if (left) {
      kept.set(line, left - 1);
      close();
    } else run.push(line);
  }
  close();
  return added;
}

/** The general vocabulary built once from its texts, for a trainer that guards many changes. */
export function vocabulary(texts) {
  const words = new Set();
  const runs = [];
  for (const text of texts) {
    const run = tokens(text).map((token) => token.word);
    for (const word of run) words.add(word);
    runs.push(run);
  }
  return { words, runs };
}

/**
 * Checks a change. `added`: the texts the change adds. `problems`: every problem of the set, trained on and kept aside,
 * as `{text, outputs, files}` (its text, its reference outputs, the names of its folder's files). `kind`: the set's
 * kind. `general`: the general texts, or what `vocabulary` built from them. Answers `{flags, refusal}`, each flag
 * `{type: "word" | "phrase", words}` in the order the change wrote them.
 */
export function guard({ added, problems, kind, general }) {
  const known = Array.isArray(general) ? vocabulary(general) : general;
  const material = [kind ?? ""];
  const names = [];
  for (const problem of problems) {
    material.push(problem.text ?? "", ...(problem.outputs ?? []));
    names.push(...(problem.files ?? []));
  }
  const runs = material.map((text) => tokens(text).map((token) => token.word));
  const particular = new Set();
  for (const word of [...runs.flat(), ...names.flatMap((name) => tokens(name).map((token) => token.word))]) {
    if (!known.words.has(word)) particular.add(word);
  }
  const phrases = new Set(runs.flatMap((run) => grams(run)));

  const found = [];
  for (const text of added) {
    const list = tokens(text);
    const quote = (from, to) => text.slice(list[from].start, list[to].end);
    // Words, and words written in pieces: pieces join across spaces or one hyphen, never across punctuation.
    const joins = (k) => PIECE.test(text.slice(list[k].end, list[k + 1].start));
    for (let i = 0; i < list.length; i++) {
      let joined = "";
      for (let size = 1; size <= JOINED && i + size <= list.length; size++) {
        if (size > 1 && !joins(i + size - 2)) break;
        joined += list[i + size - 1].word;
        if (particular.has(joined)) found.push({ at: [text, list[i].start], type: "word", key: joined, words: quote(i, i + size - 1) });
      }
      // Letter by letter: every run of more than JOINED single letters, so a letter before or after the word does not hide it.
      let letters = "";
      for (let end = i; end < list.length && list[end].word.length === 1; end++) {
        if (end > i && !joins(end - 1)) break;
        letters += list[end].word;
        if (end - i + 1 > JOINED && particular.has(letters)) found.push({ at: [text, list[i].start], type: "word", key: letters, words: quote(i, end) });
      }
    }
    // Phrases: runs of six words the material holds, merged where they overlap.
    const words = list.map((token) => token.word);
    const hits = [];
    for (let i = 0; i + PHRASE <= words.length; i++) {
      if (phrases.has(words.slice(i, i + PHRASE).join(" "))) hits.push(i);
    }
    const copied = new Set(hits.map((i) => words.slice(i, i + PHRASE).join(" ")));
    const generalHas = inGeneral(copied, known.runs);
    let from = -1;
    let to = -1;
    const close = () => {
      if (from >= 0) {
        found.push({ at: [text, list[from].start], type: "phrase", key: words.slice(from, to + 1).join(" "), words: quote(from, to) });
      }
    };
    for (const i of hits) {
      if (generalHas.has(words.slice(i, i + PHRASE).join(" "))) continue;
      if (from >= 0 && i <= to + 1) to = i + PHRASE - 1;
      else {
        close();
        from = i;
        to = i + PHRASE - 1;
      }
    }
    close();
  }

  const order = new Map(added.map((text, index) => [text, index]));
  found.sort((a, b) => order.get(a.at[0]) - order.get(b.at[0]) || a.at[1] - b.at[1]);
  const seen = new Set();
  const flags = [];
  for (const { type, key, words } of found) {
    if (seen.has(`${type} ${key}`)) continue;
    seen.add(`${type} ${key}`);
    flags.push({ type, words });
  }
  return { flags, refusal: refusal(flags) };
}

/** The words of a text, each with where it stands, lower-cased and without accents. */
function tokens(text) {
  const list = [];
  for (const match of String(text).matchAll(WORD)) {
    const word = match[0].normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    if (word) list.push({ word, start: match.index, end: match.index + match[0].length });
  }
  return list;
}

/** Every run of six words of one text. */
function grams(words) {
  const list = [];
  for (let i = 0; i + PHRASE <= words.length; i++) list.push(words.slice(i, i + PHRASE).join(" "));
  return list;
}

/** Which of the phrases the general texts hold, read in one pass. */
function inGeneral(phrases, runs) {
  const held = new Set();
  if (!phrases.size) return held;
  const firsts = new Set([...phrases].map((phrase) => phrase.slice(0, phrase.indexOf(" "))));
  for (const run of runs) {
    for (let i = 0; i + PHRASE <= run.length; i++) {
      if (!firsts.has(run[i])) continue;
      const phrase = run.slice(i, i + PHRASE).join(" ");
      if (phrases.has(phrase)) held.add(phrase);
    }
  }
  return held;
}
