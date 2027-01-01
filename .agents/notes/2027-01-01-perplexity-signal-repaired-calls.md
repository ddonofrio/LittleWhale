# The sixth look of the token-uncertainty experiment finds a write that the harness repaired

The third batch of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) had nine runs with a game and no call that wrote it. In each the model put a stray closing mark of the call's own format inside the HTML. The server then could not read the call and gave the whole block as text, and LittleWhale read the call from that text and wrote the file. The tokens were recorded as those of a call, but the reply's stream held none, so `whole-runs.mjs` left the run out as `no_call`.

A reply whose stream holds no call is now judged by the calls that the harness carried out for it, which the next request of the conversation sends back as that reply's. The tokens scored are the same ones. A reply with a call of its own in the stream is judged by that call, as before.

The change was made when the counts of the batch were known and before any value was read. Leaving the runs out would have removed eight games that pass from the controls for a slip of the model inside the very tokens that the look scores.
