#[path = "fixtures/qwen35.rs"]
mod fixture;

use lwie::model_bindings::{Bindings, BoundMixer};

#[test]
fn shared_buffer_table_binds_all_427_tensors_to_the_right_roles() {
    let mut directory = fixture::directory();
    directory.tensors.reverse();
    let limit = 2 * 1024 * 1024 * 1024;
    let bindings = Bindings::new(&directory, 16, limit).unwrap();
    let weights_base = bindings.workspace.buffer_lengths().len();
    assert_eq!(bindings.uploads().len(), 427);
    assert_eq!(bindings.layers().len(), 32);

    let assert_binding = |name, destination| {
        let expected = directory.tensors.iter().find(|t| t.name.as_str() == name).unwrap();
        let upload = bindings.uploads().iter().find(|item| item.destination == destination).unwrap();
        assert_eq!((upload.source_offset, upload.byte_len as u64), (expected.offset, expected.bytes));
    };
    assert_binding("token_embd.weight", bindings.embedding);
    assert_binding("output.weight", bindings.output);
    assert_binding("blk.0.ffn_up.weight", bindings.layers()[0].ffn_up);
    let BoundMixer::Recurrent { weights, work } = &bindings.layers()[0].mixer else { panic!() };
    assert_binding("blk.0.attn_gate.weight", weights.z);
    assert_binding("blk.0.ssm_beta.weight", weights.beta);
    assert!(work.history.buffer < weights_base);
    let BoundMixer::Attention { weights, work } = &bindings.layers()[3].mixer else { panic!() };
    assert_binding("blk.3.attn_k.weight", weights.key);
    assert!(work.key_cache.buffer < weights_base);

    for item in bindings.uploads() {
        let is_ffn_pair = bindings.layers().iter().any(|l| {
            item.destination == l.ffn_gate || item.destination == l.ffn_up
        });
        assert_eq!(item.split_ffn, cfg!(feature = "split-ffn") && is_ffn_pair);
        let buffer = item.destination.buffer;
        assert!(buffer >= weights_base);
        assert!(item.destination.byte_offset + item.byte_len <= bindings.buffer_lengths()[buffer]);
    }
    assert!(bindings.buffer_lengths().iter().all(|length| *length <= limit));
}

#[test]
fn rejects_metadata_or_limits_before_binding_the_model() {
    let mut directory = fixture::directory();
    assert!(Bindings::new(&directory, 8, 1024).is_err());
    directory.tensors[0].bytes = 0;
    assert!(Bindings::new(&directory, 8, 2 * 1024 * 1024 * 1024).is_err());
}
