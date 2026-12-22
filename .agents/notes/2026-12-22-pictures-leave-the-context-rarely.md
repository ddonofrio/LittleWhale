# Pictures leave the context rarely

In Mini Coder's third trial its checker's fifth picture passed the four an agent kept in context. The four old ones were dropped, which changed the prompt from the first of them on, and the model read 32,774 tokens again: 18 seconds to its first token, to free some 3,200. An agent that photographs a street takes dozens.

- The rule already dropped four at once, as Unsloth Studio's does, so with a cap of four the cache was lost at every fourth picture, not at each. Past the cap half of it goes now, and still at least four ([`rules.mjs`](../../engine/features/media-in-context/rules.mjs) `trimStep`): nothing changes for the caps of four and eight the presets have, and a larger cap loses the cache less often. A cap below four, which lost it at every picture, now drops all it holds. Dropping to half of a cap of four was not taken: it would lose the cache every three pictures.
- Mini Coder keeps 16. From the trace's usage a 1024×768 picture takes about 790 tokens, so 16 are a tenth of a window of 131,072, and nine stay after a drop, where one did. They also fit in the 20 MiB of images a request may carry, which 20 pictures at their largest fill. For 40 pictures in a row, that is three losses and about 177,000 tokens read again, where it was nine and about 438,000 ([the table](../../engine/features/media-in-context/README.md)).
- What a small vision model does with 16 pictures at once was not measured. The LittleWhale preset stays at four, for small windows.

What replaces a dropped picture is DeepSeek Harness's text, made of the picture's own name, digest and size, so it does not change from one request to the next. The tests were written and not run, by the maintainer's order.
