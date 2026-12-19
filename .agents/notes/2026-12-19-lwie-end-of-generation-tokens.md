# LWIE ends generation on every end token the reference engine honours

LWIE's generation loops stopped only at the GGUF's EOS, `<|im_end|>` (248046). llama.cpp b13368 also ends generation on `<|endoftext|>` (248044), and on the FIM pad, repository and file-separator tokens (248063 to 248065), which its loader adds to the end-of-generation set. Its load log reports every other control token of this GGUF as "not marked as EOG". A real request could therefore run past the point where the reference engine stops.

`qwen35::END_OF_GENERATION` lists those five IDs. `qwen35::ends_generation` decides the end in every loop: the console's plain loop, `speculate::generate` (lookup), `generate_mtp` and shadow drafting, and both of the pair's joint loops in `sequences.rs`. Sampled generation uses the same loops. Under speculation the loops already stop at the first end token among a pass's kept rows and drop the rows after it; a sequence of a pair that ends drops out. `u32::MAX` as the end token still disables ends, for checks that must reach their length.

A unit test covers the decision. The loops themselves need the model, and no prompt that ends early on the model was searched for.
