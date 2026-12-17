# Generate ten tokens from the Quijote opening

The native console keeps one Metal session across generated IDs and assembles bytes before printing. Real OmniCoder 9B Q8_0 input `"En un lugar de la mancha, de cuyo nombre no "` ended in space token 220. LWIE emitted IDs 88557, 175891, 71349, 11, 874, 6185, 40437, 27801, 1649, 17414, decoding to `" quiero acordarme, no ha mucho tiempo que viv"`. The newly generated leading space is part of the output. This is native execution, not a throughput or cross-engine parity claim.
