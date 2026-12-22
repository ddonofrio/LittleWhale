import assert from "node:assert/strict";
import { test } from "node:test";
import { chronometer, elapsedText } from "./rules.mjs";

const at = (minutes) => minutes * 60_000;
const TASK = { id: 1, startedAt: 0 };

test("each interval of a task is told once, with the whole minutes that passed", () => {
  const tell = (now, told) => chronometer({ task: TASK, now, minutes: 5, told });
  assert.equal(tell(at(5) - 1, null).minutes, null);
  const first = tell(at(5), null);
  assert.equal(first.minutes, 5);
  assert.equal(tell(at(9), first.told).minutes, null);
  const late = tell(at(23.5), first.told);
  assert.equal(late.minutes, 23, "one long call passes several intervals: they are told as one");
  assert.equal(tell(at(24), late.told).minutes, null);
  assert.equal(tell(at(25), late.told).minutes, 25);
});

test("another task, or the same one started again, has a time of its own", () => {
  const { told } = chronometer({ task: TASK, now: at(20), minutes: 5, told: null });
  assert.equal(chronometer({ task: { id: 2, startedAt: at(20) }, now: at(21), minutes: 5, told }).minutes, null);
  assert.equal(chronometer({ task: { id: 2, startedAt: at(20) }, now: at(25), minutes: 5, told }).minutes, 5);
  assert.equal(chronometer({ task: { id: 1, startedAt: at(30) }, now: at(35), minutes: 5, told }).minutes, 5);
});

test("the sentence says the minutes and asks for nothing", () => {
  assert.equal(elapsedText(15), "You have been working on your current task for 15 minutes.");
  assert.equal(elapsedText(1), "You have been working on your current task for 1 minute.");
});
