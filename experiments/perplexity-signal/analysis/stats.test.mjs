import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapAuc, matchedAuc, mean, median, percentileInterval, permutationP, quantile, random, sampleWithout } from "./stats.mjs";

/** One item per event, each with every control: the plain area under the curve. */
const plain = (events, controls) => events.map((value) => ({ events: [value], controls }));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} is not ${expected}`);

test("a quantile interpolates between the two nearest values", () => {
  assert.equal(quantile([4, 1, 3, 2], 0.5), 2.5);
  close(quantile([1, 2, 3, 4], 0.9), 3.7); // position 0.9 x 3 = 2.7, between 3 and 4
  assert.equal(quantile([10, 20, 30, 40, 50], 0.25), 20);
  assert.equal(quantile([7], 0.9), 7);
  assert.equal(quantile([1, 2], 0), 1);
  assert.equal(quantile([1, 2], 1), 2);
  assert.equal(quantile([], 0.5), null);
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(mean([1, 2, 6]), 3);
  assert.equal(mean([]), null);
});

test("a quantile sorts by number and leaves its input as it was", () => {
  const values = [10, 9, 2];
  assert.equal(quantile(values, 1), 10);
  assert.deepEqual(values, [10, 9, 2]);
});

test("the area under the curve counts a tie as one half", () => {
  // Pairs: 1>0, 1=1, 1<2 | 2>0, 2>1, 2=2: 1 + .5 + 0 + 1 + 1 + .5 = 4 of 6.
  close(matchedAuc(plain([1, 2], [0, 1, 2])), 4 / 6);
  assert.equal(matchedAuc(plain([3, 4], [1, 2])), 1);
  assert.equal(matchedAuc(plain([1, 2], [3, 4])), 0);
  assert.equal(matchedAuc(plain([5, 5], [5, 5, 5])), 0.5);
  assert.equal(matchedAuc([]), null);
});

test("each event weighs the same however many scores or controls it has", () => {
  // Event scores: 1 (weight 1), then 0 and 3 (weight 1/2 each). Controls: 2 (weight 1), then 0, 0 (1/2 each).
  // Score 1: against 2 -> 0, against the zeros -> 1: 1. Score 0: 0 + .5 = .5. Score 3: 1 + 1 = 2.
  // Sum = 1 + .5 x .5 + .5 x 2 = 2.25, over 2 x 2.
  close(matchedAuc([{ events: [1], controls: [2] }, { events: [0, 3], controls: [0, 0] }]), 2.25 / 4);
});

test("the bootstrap resamples events together with their controls", () => {
  // A: event 1, control 0. B: event 0, control 1. Of the four equally likely samples, AA gives 1, BB gives 0, and AB
  // and BA give (1>0) + (1=1)/2 + (0=0)/2 + (0<1) = 2 of 4.
  const values = bootstrapAuc([{ events: [1], controls: [0] }, { events: [0], controls: [1] }], 8000, random("b"));
  assert.deepEqual([...new Set(values)].sort(), [0, 0.5, 1]);
  const share = (value) => values.filter((other) => other === value).length / values.length;
  assert.ok(Math.abs(share(1) - 0.25) < 0.02 && Math.abs(share(0) - 0.25) < 0.02 && Math.abs(share(0.5) - 0.5) < 0.02);
  assert.deepEqual(bootstrapAuc(plain([3, 4], [1, 2]), 50, random("b")), new Array(50).fill(1));
});

test("a percentile interval cuts the same share from both ends", () => {
  const [low, high] = percentileInterval(Array.from({ length: 101 }, (_, index) => index), 0.95);
  close(low, 2.5);
  close(high, 97.5);
});

test("a permutation p counts the values at least as large, and the observed one itself", () => {
  assert.equal(permutationP(3, [1, 2, 3, 4]), 3 / 5);
  assert.equal(permutationP(9, [1, 2, 3, 4]), 1 / 5);
  assert.equal(permutationP(0, [1, 2, 3, 4]), 1);
});

test("a tiny permutation test gives the p of its exact distribution", () => {
  // Five places with scores 0..4 and one event, at the highest. Each place is equally likely: p = 1/5.
  const next = random("exact");
  const statistic = (place) => matchedAuc([{ events: [place], controls: [0, 1, 2, 3, 4].filter((other) => other !== place) }]);
  const shuffled = Array.from({ length: 20000 }, () => statistic(Math.floor(next() * 5)));
  assert.ok(Math.abs(permutationP(statistic(4), shuffled) - 0.2) < 0.01);
  assert.ok(Math.abs(permutationP(statistic(2), shuffled) - 0.6) < 0.015);
});

test("the generator repeats for a seed, differs between seeds, and is even", () => {
  const draw = (seed) => { const next = random(seed); return Array.from({ length: 5 }, next); };
  assert.deepEqual(draw("1:L1"), draw("1:L1"));
  assert.notDeepEqual(draw("1:L1"), draw("1:L2"));
  const next = random("even");
  const values = Array.from({ length: 20000 }, next);
  assert.ok(Math.abs(mean(values) - 0.5) < 0.01);
  assert.ok(values.every((value) => value >= 0 && value < 1));
});

test("sampling without replacement visits every index once", () => {
  assert.deepEqual([...sampleWithout(6, random("s"))].sort(), [0, 1, 2, 3, 4, 5]);
});
