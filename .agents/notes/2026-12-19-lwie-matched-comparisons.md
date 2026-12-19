# Measure matched LWIE request pairs

The [two-request suite](../../inference/tests/suite50k/README.md) gained a full-run driver for stock llama.cpp and the existing LWIE plain greedy path. It measured each request and the pair from one engine clock and preserved every output ID and raw repetition. The fixed reference files stayed intact.

The [report generator](../../inference/tests/suite50k/matched.py) required complete repeated runs on the same inputs and strict token identity on both requests before comparing performance. It put eligible measurements in side-by-side and chronological tables and recorded excluded comparisons in a separate audit.
