// The statistics of the looks, as plain functions. Everything random takes a generator made from a seed.

/** A generator of numbers in [0, 1) that repeats for the same seed text (FNV-1a into splitmix32). */
export function random(seed) {
  let state = 0x811c9dc5;
  for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 0x01000193);
  return () => {
    state = (state + 0x9e3779b9) | 0;
    let mixed = state ^ (state >>> 16);
    mixed = Math.imul(mixed, 0x21f0aaad);
    mixed ^= mixed >>> 15;
    mixed = Math.imul(mixed, 0x735a2d97);
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 4294967296;
  };
}

export const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/** The quantile `q` of the values, linear between the two nearest (position q x (n - 1) of the sorted values). */
export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = Float64Array.from(values).sort();
  const at = q * (sorted.length - 1);
  const below = Math.floor(at);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (at - below) * (sorted[above] - sorted[below]);
}

export const median = (values) => quantile(values, 0.5);

/** The indexes 0..n-1 in random order, drawn one at a time, so a caller can stop early. */
export function* sampleWithout(n, next) {
  const moved = new Map();
  for (let last = n - 1; last >= 0; last--) {
    const pick = Math.floor(next() * (last + 1));
    yield moved.get(pick) ?? pick;
    moved.set(pick, moved.get(last) ?? last);
  }
}

/**
 * The area under the curve of items `{events: [score], controls: [score]}`, one per event: the chance that an event's
 * score is above a control's, a tie counting one half. Every item weighs the same: its weight is spread evenly over its
 * event scores and, apart, over its controls. With one score per event and equal numbers of controls this is the plain
 * area. Returns a function of how many times each item counts, so that a resample need not sort again; it gives null
 * when nothing counts.
 */
function areaOf(items) {
  const entries = items.flatMap(({ events, controls }, item) => [
    ...events.map((score) => ({ score, item, event: 1 / events.length, control: 0 })),
    ...controls.map((score) => ({ score, item, event: 0, control: 1 / controls.length })),
  ]);
  entries.sort((a, b) => a.score - b.score);
  return (counts) => {
    let area = 0;
    let eventsSeen = 0;
    let controlsBelow = 0;
    for (let from = 0; from < entries.length; ) {
      let events = 0;
      let controls = 0;
      let to = from;
      for (; to < entries.length && entries[to].score === entries[from].score; to++) {
        events += entries[to].event * counts[entries[to].item];
        controls += entries[to].control * counts[entries[to].item];
      }
      area += events * (controlsBelow + controls / 2);
      eventsSeen += events;
      controlsBelow += controls;
      from = to;
    }
    return eventsSeen && controlsBelow ? area / (eventsSeen * controlsBelow) : null;
  };
}

export const matchedAuc = (items) => areaOf(items)(new Array(items.length).fill(1));

/** The area of `times` resamples of the events, each drawn with its controls. */
export function bootstrapAuc(items, times, next) {
  const area = areaOf(items);
  return Array.from({ length: times }, () => {
    const counts = new Array(items.length).fill(0);
    for (let draw = 0; draw < items.length; draw++) counts[Math.floor(next() * items.length)]++;
    return area(counts);
  });
}

/** The interval that holds the middle `level` of the values. */
export const percentileInterval = (values, level) => [quantile(values, (1 - level) / 2), quantile(values, (1 + level) / 2)];

/** The share of shuffled values at least as large as the observed one, the observed one counted among them. */
export const permutationP = (observed, shuffled) => (1 + shuffled.filter((value) => value >= observed - 1e-12).length) / (1 + shuffled.length);
