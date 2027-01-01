import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PROGRAMS } from "../outcomes/zib/check.mjs";
import { PLACES, TASKS, rulesOf, taskOf, touchedBy } from "./tasks.mjs";

/** The file and the SHA-256 of the prompt of each task. Runs are comparable only while a prompt keeps every byte. */
const FIXED = {
  pong: ["pong.html", "6f25b6aa763b9d4527e826de0601a81c1e0124ac71989a998b4368d1f73fd6bd"],
  "hello-python": ["hello.py", "759bd2892362fe9e237d4eb742936f43d6aefa3d1b9a84cf67853fdfa6288e2b"],
  "hello-javascript": ["hello.js", "a1febf2d36d341a9037b7d42cc44e37df488475fe61e7ee47f56936d061b3845"],
  "hello-java": ["Hello.java", "45acfe83948f59b3f91d022c035cd75f25f3d9fd83ffd6065391985a7706d101"],
  "hello-c": ["hello.c", "cef3d526a8140e71e262479d1a3a7888f8cfa804c2a5eda18bcbe74a2faffdbc"],
  "hello-cpp": ["hello.cpp", "f12ee62b6bf4136dd7a479c4b79d399569ad385e04ebfc6fa8f627b5b6bdd449"],
  "hello-rust": ["hello.rs", "8cbfc900fde6c49d6363905aff24bd04721b6111792951005f344584e2e6876a"],
  "hello-bash": ["hello.sh", "732f11da16518046cc1d34d93883a57e14c165bb654749560e41d323e0a54a9e"],
  "fizzbuzz-python": ["fizzbuzz.py", "241e9fb98e048dfd4928ba9b6c150b546fb9f324353859d401de2b8c839c58d3"],
  "fizzbuzz-javascript": ["fizzbuzz.js", "aee71ec59202743efd1184526b7b0f5e474979055bbc35cd126b9f55b19e7561"],
  "fizzbuzz-java": ["FizzBuzz.java", "2d6d67d1fccf4f3aba404b07a5cadbe1bd403fca877facf3a179f949caaca793"],
  "fizzbuzz-c": ["fizzbuzz.c", "84002e87c0f9e35636d19f38e05ad41eb55b4af6076fcddb1f7b1212cd52cc76"],
  "fizzbuzz-cpp": ["fizzbuzz.cpp", "455e051e77e2388260796e1a6981dc5eb1449531f05cb9c855329e191bde5228"],
  "fizzbuzz-rust": ["fizzbuzz.rs", "bbf6a7092e0b877cd95a72def1a8389de0e2a8de26306159c3c2bf763954de50"],
  "fizzbuzz-bash": ["fizzbuzz.sh", "32b0c45ffd052a8615eb185e9f5c2e51d5c7dce1e4ecca34e819098482c114af"],
  "fizzbuzz-swap-python": ["fizzbuzz.py", "47426d52db9f8f641bb07d7216899f8f602cae7d5381d771bfdbe9815b2b1010"],
  "fizzbuzz-seven-python": ["fizzbuzz.py", "d2bb90f53aac16d2384dc0d8b08b7594c512206afa77b7d69331181ea91ca885"],
  "fizzbuzz-down-python": ["fizzbuzz.py", "9f27a923e0f1a2861d6a87b1a11134e5149541fddf7835f6e9ca32e1d0448a73"],
  "fizzbuzz-both-python": ["fizzbuzz.py", "3e6a3fd30a76f5fc61d3b3ddc1a00a176cb214a9ce2694c19c55b3e7bebda4bc"],
  "fizzbuzz-rest-python": ["fizzbuzz.py", "2c4d1663389abe749d1dd24463fb57eb916786e34b276c60a32570699e38f290"],
  zib: ["zib.py", "9d3fb085fa9919b65305ae777c890e9f8ad77c7d2c573b560400e9246fa199bd"],
  bqueue: ["bqueue.hpp", "2384ccbf7d115d7684c3c4f50cacf62630f20eb4f316e5270e2db99c61851c73"],
};

test("every task asks for its file with the very text that was fixed", () => {
  assert.deepEqual(Object.fromEntries(TASKS.map(({ code, file, prompt }) => [code, [file, createHash("sha256").update(prompt).digest("hex")]])), FIXED);
  for (const { file, prompt } of TASKS) assert.ok(prompt.includes(file));
});

test("a task is found by its code, and a code that does not exist is refused with those that do", () => {
  assert.deepEqual([taskOf("zib").file, taskOf("hello-java").language, taskOf("bqueue").check], ["zib.py", "java", "bqueue"]);
  assert.throws(() => taskOf("Write hello.html"), /no task Write hello\.html\. The tasks are pong, hello-python/);
});

test("the rules of a task to be marked are those that its check names, and a task without any has none", () => {
  assert.deepEqual(rulesOf("zib"), [...new Set(PROGRAMS.flatMap(({ rules }) => rules))].sort());
  assert.deepEqual(rulesOf("bqueue"), []);
});

test("the small programs with one clause changed have the places of the plain one, and say which of them the change touches", () => {
  const touched = { swap: ["first", "second"], seven: ["second", "both"], down: ["count"], both: ["both"], rest: ["first", "both"] };
  assert.deepEqual(PLACES, ["count", "both", "first", "second", "number"]);
  for (const [change, places] of Object.entries(touched)) {
    const code = `fizzbuzz-${change}-python`;
    assert.deepEqual([rulesOf(code), touchedBy(code)], [PLACES, places]);
    assert.deepEqual([taskOf(code).language, taskOf(code).check, Object.keys(taskOf(code))], ["python", "output", Object.keys(taskOf("fizzbuzz-python"))]);
  }
  assert.deepEqual([rulesOf("fizzbuzz-python"), touchedBy("fizzbuzz-python")], [PLACES, []]);
  for (const code of ["hello-python", "fizzbuzz-c", "zib", "pong"]) assert.deepEqual(touchedBy(code), []);
  assert.deepEqual([rulesOf("hello-python"), rulesOf("fizzbuzz-c")], [[], []]);
});
