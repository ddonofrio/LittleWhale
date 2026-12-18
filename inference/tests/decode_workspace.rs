use lwie::{attention_inputs::KV_SLOT_BYTES, decode_workspace::{DecodeWorkspace, Persistent}};

#[test]
fn layers_keep_private_state_but_reuse_mixer_scratch() {
    let capacity = 128;
    let cap = 3 * 1024 * 1024;
    let plan = DecodeWorkspace::new(capacity, cap).unwrap();
    let mut ranges = vec![plan.rotation()];
    let mut recurrent = 0;
    let mut attention = 0;
    for (layer, storage) in plan.persistent().iter().enumerate() {
        match *storage {
            Persistent::Recurrent { history, state } => {
                assert_ne!(layer % 4, 3);
                assert_eq!(history.byte_len, 3 * 8192 * 4);
                assert_eq!(state.byte_len, 32 * 128 * 128 * 4);
                ranges.extend([history, state]);
                recurrent += 1;
            }
            Persistent::Attention { key, value } => {
                assert_eq!(layer % 4, 3);
                assert_eq!(key.byte_len, capacity * KV_SLOT_BYTES);
                assert_eq!(value.byte_len, key.byte_len);
                ranges.extend([key, value]);
                attention += 1;
            }
        }
    }
    #[cfg(feature = "attention-chunked")]
    {
        let partials = plan.partials();
        assert_eq!(Some(partials.byte_len), lwie::attention_dispatch::attention_partials_bytes(capacity, lwie::decode_workspace::PARTIAL_ROWS));
        assert_eq!(plan.attention(3).unwrap().partials, partials.start);
        assert_eq!(plan.attention(31).unwrap().partials, partials.start);
        ranges.push(partials);
    }
    assert_eq!((recurrent, attention, plan.reset_ranges().count()), (24, 8, 48));
    assert!(plan.buffer_lengths().iter().all(|length| *length <= cap));
    ranges.sort_by_key(|r| (r.start.buffer, r.start.byte_offset));
    for r in &ranges {
        assert_eq!(r.start.byte_offset % 256, 0);
        assert!(r.start.byte_offset + r.byte_len <= plan.buffer_lengths()[r.start.buffer]);
    }
    for pair in ranges.windows(2) {
        if pair[0].start.buffer == pair[1].start.buffer {
            assert!(pair[0].start.byte_offset + pair[0].byte_len <= pair[1].start.byte_offset);
        }
    }

    let recurrent = plan.recurrent(0).unwrap();
    let attention = plan.attention(3).unwrap();
    assert_eq!(recurrent.qkv, attention.query_gate);
    assert_eq!(recurrent.mixed, attention.mixed);
    assert_eq!(recurrent.output, attention.output);
    assert_ne!(recurrent.qkv, recurrent.mixed);
    assert_ne!(recurrent.mixed, recurrent.output);
    assert_ne!(recurrent.history, plan.recurrent(1).unwrap().history);
    assert!(plan.attention(0).is_none());
    assert!(plan.recurrent(3).is_none());
    assert!(plan.recurrent(32).is_none());
}

#[test]
fn reject_zero_capacity_and_unrepresentable_cache_or_state() {
    assert!(DecodeWorkspace::new(0, usize::MAX).is_err());
    assert!(DecodeWorkspace::new(usize::MAX, usize::MAX).is_err());
    let limit = 2 * 1024 * 1024;
    assert!(DecodeWorkspace::new(8, limit - 1).is_err());
    assert!(DecodeWorkspace::new(limit / KV_SLOT_BYTES + 1, limit).is_err());
    let largest = limit / KV_SLOT_BYTES;
    // With eight rows the chunk partials outgrow an FP16 cache, so they also
    // decide whether the largest cache that fits the limit is accepted.
    #[cfg(feature = "attention-chunked")]
    let fits = lwie::attention_dispatch::attention_partials_bytes(largest, lwie::decode_workspace::PARTIAL_ROWS)
        .is_some_and(|bytes| bytes <= limit);
    #[cfg(not(feature = "attention-chunked"))]
    let fits = true;
    assert_eq!(DecodeWorkspace::new(largest, limit).is_ok(), fits);
    assert!(DecodeWorkspace::new(largest / 2, limit).is_ok());
}

/// A 50,000-token prompt plus 1,024 generated tokens, with slack: the K/V of
/// the eight attention layers, the rotation rows and the chunk partials are
/// the parts that grow with the capacity; each range stays inside one buffer
/// even when the device limit makes the arena split them across buffers.
#[test]
fn a_long_context_workspace_lays_out_every_cache_in_whole_ranges() {
    let capacity = 51_200;
    let limit = 256 * 1024 * 1024;
    let plan = DecodeWorkspace::new(capacity, limit).unwrap();
    let kv: usize = plan.persistent().iter().map(|p| match *p {
        Persistent::Attention { key, value } => {
            assert_eq!(key.byte_len, capacity * KV_SLOT_BYTES);
            assert!(key.start.byte_offset + key.byte_len <= plan.buffer_lengths()[key.start.buffer]);
            assert!(value.start.byte_offset + value.byte_len <= plan.buffer_lengths()[value.start.buffer]);
            key.byte_len + value.byte_len
        }
        Persistent::Recurrent { .. } => 0,
    }).sum();
    assert_eq!(kv, 8 * 2 * capacity * KV_SLOT_BYTES);
    #[cfg(feature = "kv-fp16")]
    assert_eq!(kv, 1_677_721_600);
    assert_eq!(plan.rotation().byte_len, capacity * 32 * 2 * 4);
    #[cfg(feature = "attention-chunked")]
    assert_eq!(plan.partials().byte_len, 800 * 16 * 260 * 4 * lwie::decode_workspace::PARTIAL_ROWS);
    assert!(plan.buffer_lengths().len() > 1 && plan.buffer_lengths().iter().all(|&l| l <= limit));
}
