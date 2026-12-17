# Add a single-query grouped attention step to LWIE

The [Metal kernel](../../inference/src/attention_step.metal) uses online softmax for one query per head. The [scalar reference](../../inference/src/attention.rs) computes scores and applies a conventional max-subtracted softmax so later tests can compare different reduction orders.
