# The looks at the first call gained the token where the tool is chosen

`first-call.mjs` of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) gained a third look, L11, and its description of the draw moved to the same token.

L10 scored the tokens that write the tool's name. On the recorded runs that set unlike places side by side: the name of the offered tool begins in the token that also holds the mark before it, so its first token is the choice of the tool, while the name that was not offered begins one token later, after a token that holds the mark alone and has already made the choice. L10's figures and the draw of the name therefore said nothing about the choice on one of the two sides.

L11 scores the one token that holds the byte before the name, which is the choice on both sides. It has its word from the entropy alone, since the surprisal of the drawn token says which token was drawn and the drawn token is what puts a run on a side. The draw is now described at that token, names the tokens that were drawn, and says whether every run wrote the same tokens of the call before it; only then are the two sides at the same place.

`judgeSides` of `whole-runs.mjs` takes the names of the signals that give a look its word, so that a look may have one.

L11 was fixed in the procedure after L9 and L10 were read and before any value at that token was read on the side of the tool that was not offered.
