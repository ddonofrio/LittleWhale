# Price a lane's rows by the attention reader that serves it

The policy of the two-sequence speculative loop priced every extra row of a lane at the serial chunked reader's cost, which reads the whole cache once per row (0.9e-4 ms per position of context, about 4.5 ms at 50,000 tokens). The split chunked reader and the matrix reader now charge far less per row, so the policy under-used wide lanes and long drafts at long context.

- [`speculate.rs`](../../inference/src/speculate.rs): `lane_table` picks the table for the reader that will serve a lane, and `lane_cost` scales it by the context. Each table gives ms per position of context over the eight attention layers, for 1 to 8 rows.
  - `MATRIX_LANE_MS` applies wherever `MatrixReader`'s rule (`LWIE_ATTENTION_MATRIX`, by default lanes of two rows or more from 2,048 positions) sends the lane: 1.30e-4 for the first row and 0.05e-4 for each further one (its coder's fit at 50,000).
  - `SPLIT_LANE_MS` applies otherwise. It comes from the split kernels' 0.819, 1.07, 1.82 and 3.11 ms per layer at 50,000 positions for 1, 2, 4 and 8 rows.
  - `SERIAL_LANE_MS` applies with `LWIE_CHUNKED_READER=serial`: 2.02e-4 for the first row and 0.9e-4 for each further one.

  `pass_cost` reads `lane_cost`; when a reader changes, only these tables change.
- The head's draft length is `draft_length`. It is `carry_drafted` with the pass priced by `pass_cost` over that sequence's context, and equals `carry_drafted` at short context (unit-tested). The joint loop in [`sequences.rs`](../../inference/src/sequences.rs) uses it.
