# Developing this project

How a change is made, so that every change reads the same whoever made it: a person or an agent. [AGENTS.md](AGENTS.md) holds the rules; this page is about the change itself.

## One change

A task holds **one change**: one bug fixed, one gap closed, one behavior added. A reviewer can read it in one sitting, and it can be reverted alone. A change that grows past a few files of code is two changes: finish the first, then make the second.

## Step by step

1. Write the test that shows the problem or the new behavior, and see it fail for the right reason.
2. Make the smallest change that makes it pass.
3. Run that test file, then every test. All of them pass.
4. Update the documentation the change touches: the README, the guide, and the log of changes if the project keeps one.
5. Read the diff: only this change, no leftover print, commented-out code, or scratch file.
6. Commit.

A test's name is the behavior as a sentence: `an empty name is refused`. Never weaken or delete a test to make a change pass.

## The commit message

- **The first line says what the change does**, as an order: one sentence in the imperative, at most 70 characters, a capital first, no full stop, no prefix (`fix:`, `feat:`). About the behavior, not the code: `Refuse an empty name`, not `Fix validate()`.
- **The body is the task's description**, below.

## The task's description

Four sections, always these, in this order. Write `None.` under a section with nothing to say.

```markdown
## Problem

What is wrong or missing, for whom, and how to see it: the steps, what happens, and what should happen.

## Change

What the change does, in plain words, then each file with one line on what changed in it.

## Tests

Each test added (its file and its name), and each command run with its result in numbers.

## Notes

What a reviewer should look at twice, what was left out on purpose, and what is left for later.
```

Write it for a reviewer who has not seen the code: complete sentences, the real commands and their real output, no praise of the change.
