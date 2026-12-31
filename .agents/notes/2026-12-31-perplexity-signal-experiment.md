# A recorder and an analysis for the token-uncertainty experiment

[`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) was added, with its first part: a proxy that stands between LittleWhale and LWIE and records every chat exchange of a run, with the log-probability, rank, entropy, and margin that LWIE returns for each token. The experiment asks whether those values show the moments where an agent goes wrong.

A proxy was chosen over a feature of the engine because it sees the exact bytes in both directions and leaves LittleWhale's code as it is. It also sends three things LittleWhale does not: the request for the records, a seed of its own for each request, and a reply limit where LittleWhale sends none and LWIE would cut the reply at its profile's 1,024 tokens. It takes the records out of the reply, so LittleWhale reads what it would without the experiment.

The values of the tokens the model read are not asked for during the run, since LWIE then reads the whole prompt token by token. A second command sends the recorded requests again and stores those values beside the originals.

The second part, [`analysis/`](../../experiments/perplexity-signal/analysis/README.md), reads the recordings by a procedure that was fixed before any run existed, so that patterns are not read into noise. It builds a bundle without any value for the people who mark where the agent went wrong, freezes their markings, and then carries out five looks that were listed in advance, each with matched controls, a bootstrap interval, and a permutation test. Its answer is one of three words: visible, noise, or not enough events.

The recorder was tested against a server of its own tests only, and the analysis on synthetic recordings only: no run of LittleWhale and no LWIE has gone through either yet. On synthetic recordings with no effect the interval of a look excluded one half somewhat too often, which the analysis README states; no such recording came out visible. The command that starts both programs and drives the runs is left for later.
