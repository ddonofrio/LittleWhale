# Developing the references

How LittleWhale's own reference entries are kept. What an entry is and how it is laid out is in [README.md](README.md); how a change and its pull request are made is in the root [DEVELOPMENT.md](../DEVELOPMENT.md).

## The rule

An entry LittleWhale carries always matches its workflow and its problem as the repository has them: a training of that workflow and problem takes it. [`web/tests/references.test.mjs`](../web/tests/references.test.mjs), run by `npm test`, fails when one does not, and when an entry does not read or holds anything of the machine it was made on (an absolute path, a local address, a home's path, a provider, a key, a cost, a run's scratch, a definition, a judgement), or keeps more than its note of what a web tool brought from outside, or keeps what only the provider can use (a replay state, a signature, an encrypted payload, a response, request or call id the provider gave).

So a change to a workflow's texts (its nodes or arrows, a harness's swarms, services, MCP servers or per-agent options, a swarm, an agent, a prompt text) or to a problem (its text, its starting files, how its set says it arrives, and for a moment of a board what happened on the board, the files of its commits included) that an entry depends on refreshes the entry or removes it, in the same change. A change to a harness's own options, such as a value an engine change adds, keeps it.

A new per-agent option changes the print of what the model reads (`reading` in `record.json`) even where it is off and the model reads the same. Then the print alone is written again, once it is shown that without the new option it is still the recorded one.

So does a tool whose library file moved, as one LittleWhale starts to adapt does: an agent names its tools by path. The print alone is written again when, with the old path put back, it is still the recorded one, and no agent that has the tool ran in the entry's example run, so that nothing in the entry was made with the tool as it was. Otherwise the entry is refreshed.

## Refreshing an entry

An entry is written by a training, scrubbed, in the home of the one who runs it; carrying it is a copy.

1. Start LittleWhale from this checkout on a home of your own, and train the workflow on the problem set with **Measure the reference and the start again** ticked (rounds can be 1). Round 0 measures the reference and writes it to `<home>/references/<workflow id>/<problem set>/<problem>/`.
2. Copy that folder over `references/littlewhale/<workflow id>/<problem set>/<problem>/`, replacing it whole.
3. Read the copy: `record.json` names who made it and when; the traces hold what the agents read and wrote, a note in place of what a web tool brought from outside, and nothing of your machine (`npm test` checks the last two).
4. Name no model outside `record.json`: a README or a log that names one reads as a recommendation.
5. Update the entry's line in [README.md](README.md), and run `node --test web/tests/references.test.mjs`.

To remove an entry, delete its folder and its line in [README.md](README.md).
