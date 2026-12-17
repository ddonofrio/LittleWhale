# Add a two-token attention cache fixture

[The fixture](../../inference/tests/attention_chain_metal.swift) encoded attention input preparation and decode at separate cache offsets, then compared both outputs with an analytical reference. It captured the first slot on-device, so the second token could not appear correct by relying on a host wait between tokens. The Swift host type-checked; the Metal run remained pending.
