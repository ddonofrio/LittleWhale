// An agent's prompts: a library prompt, one section of it, or a text of its own; and what an agent lacks to run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { missingParts, promptKey, promptSection, promptText } from "../public/agent.js";

const VENDORED = `## Description

Get answers.

## Prompt

You are in Ask mode.

### Guidelines

- Answer clearly.

## When the client is not vscode or jetbrains

Use ASCII diagrams.`;

test("a section is the text under its heading, up to the next heading of the same level or higher", () => {
  assert.equal(promptSection(VENDORED, "Description"), "Get answers.");
  assert.equal(promptSection(VENDORED, "Prompt"), "You are in Ask mode.\n\n### Guidelines\n\n- Answer clearly.");
  assert.equal(promptSection(VENDORED, "When the client is not vscode or jetbrains"), "Use ASCII diagrams.");
  assert.equal(promptSection(VENDORED, "Guidelines"), "- Answer clearly.", "a deeper heading is a section too");
});

test("a section that is not there is null", () => {
  assert.equal(promptSection(VENDORED, "Missing"), null);
  assert.equal(promptSection("No headings at all.", "Prompt"), null);
});

test("a library prompt with a section gives only that section; without one, the whole text", () => {
  assert.equal(promptText({ path: "kilo/agents/ask.md", section: "Prompt" }, VENDORED), promptSection(VENDORED, "Prompt"));
  assert.equal(promptText({ path: "kilo/agents/ask.md" }, VENDORED), VENDORED);
  assert.equal(promptText({ path: "kilo/agents/ask.md", section: "Missing" }, VENDORED), "");
  assert.equal(promptText({ text: "Own words." }, undefined), "Own words.");
});

test("a library prompt is told apart by its path and section", () => {
  assert.equal(promptKey({ path: "a.md" }), "a.md");
  assert.equal(promptKey({ path: "a.md", section: "Lead rules" }), "a.md#Lead rules");
  assert.notEqual(promptKey({ path: "a.md", section: "Lead" }), promptKey({ path: "a.md", section: "Coder" }));
});

test("an agent needs a model to run, and no prompt: a harness gives an agent without one its own", () => {
  assert.deepEqual(missingParts({ models: [], prompts: [] }), ["model"]);
  assert.deepEqual(missingParts({ models: [{ modelId: "m" }], prompts: [] }), []);
});
