# Don Quixote test texts

**What they are.** Two passages of Don Quixote in Spanish, from Project Gutenberg ebook 2000 (public domain), to use as prose prompts.

- `quijote_3000.txt`: the opening of the First Part. LWIE's tokenizer gives 4,252 IDs for the whole file.
- `quijote_deep_3000.txt`: a passage from the middle of the Second Part, cut at a sentence boundary: 3,097 IDs.

**How to use them.** Pass the text as the prompt, or tokenize it once and keep the first N IDs. They live in `inference/tests/fixtures/` on the branch that made them.

**What to know before trusting a figure from them.** With greedy generation the model does not stay on new prose for long, and repeated text is easier to generate fast than new text:

- From the 13-ID prompt `En un lugar de la mancha, de cuyo nombre no ` it recites the novel's first paragraph, and after about 284 tokens it starts the opening again.
- After `quijote_3000.txt` it writes about 87 tokens of new text and then repeats one clause to the end.
- After `quijote_deep_3000.txt` it writes about 60 tokens of new text and then cycles a list.

So a worst-case figure on prose is the one measured over the stretch before the repetition. Report that stretch separately from a longer run.
