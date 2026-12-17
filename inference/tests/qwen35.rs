use lwie::{gguf::{Directory, Tensor, TensorType::{F32, Q8_0}}, qwen35::{bind, Mixer}};

fn fixture() -> Directory {
    let mut tensors = Vec::new();
    let mut add = |name, dimensions: &[u64], kind| {
        tensors.push(Tensor { name, dimensions: dimensions.to_vec(), kind, offset: 0, bytes: 0 });
    };
    add("token_embd.weight".into(), &[4096, 248320], Q8_0);
    add("output.weight".into(), &[4096, 248320], Q8_0);
    add("output_norm.weight".into(), &[4096], F32);
    for i in 0..32 {
        let mut layer = |name, dims: &[u64], kind| add(format!("blk.{i}.{name}"), dims, kind);
        layer("attn_norm.weight", &[4096], F32);
        layer("post_attention_norm.weight", &[4096], F32);
        layer("ffn_up.weight", &[4096,12288], Q8_0);
        layer("ffn_gate.weight", &[4096,12288], Q8_0);
        layer("ffn_down.weight", &[12288,4096], Q8_0);
        if i % 4 == 3 {
            layer("attn_q.weight", &[4096,8192], Q8_0);
            layer("attn_k.weight", &[4096,1024], Q8_0);
            layer("attn_v.weight", &[4096,1024], Q8_0);
            layer("attn_output.weight", &[4096,4096], Q8_0);
            layer("attn_q_norm.weight", &[256], F32);
            layer("attn_k_norm.weight", &[256], F32);
        } else {
            layer("attn_qkv.weight", &[4096,8192], Q8_0);
            layer("attn_gate.weight", &[4096,4096], Q8_0);
            layer("ssm_conv1d.weight", &[4,8192], F32);
            layer("ssm_dt.bias", &[32], F32);
            layer("ssm_a", &[32], F32);
            layer("ssm_alpha.weight", &[4096,32], Q8_0);
            layer("ssm_beta.weight", &[4096,32], Q8_0);
            layer("ssm_norm.weight", &[128], F32);
            layer("ssm_out.weight", &[4096,4096], Q8_0);
        }
    }
    Directory { data_offset: 0, tensors }
}

fn rejected(directory: &Directory, needle: &str) {
    match bind(directory) {
        Ok(_) => panic!("invalid layout was accepted"),
        Err(error) => assert!(error.to_string().contains(needle), "{error}"),
    }
}

#[test]
fn the_exact_schema_binds_independently_of_directory_order() {
    let mut dir = fixture();
    assert_eq!(dir.tensors.len(), 427);
    dir.tensors.reverse();
    let layout = bind(&dir).unwrap();
    assert_eq!(layout.layers.len(), 32);
    for (i, layer) in layout.layers.iter().enumerate() {
        assert_eq!(matches!(&layer.mixer, Mixer::Attention { .. }), i % 4 == 3);
    }
}

#[test]
fn missing_and_unexpected_tensors_are_rejected() {
    let mut dir = fixture();
    dir.tensors[0].name = "unexpected".into();
    rejected(&dir, "Missing tensor token_embd.weight");
    let mut dir = fixture();
    dir.tensors.push(Tensor { name: "extra".into(), dimensions: vec![1], kind: F32, offset: 0, bytes: 0 });
    rejected(&dir, "Unexpected tensor extra");
}

#[test]
fn a_duplicate_or_a_wrong_shape_or_type_is_rejected() {
    let mut dir = fixture();
    dir.tensors[1].name = dir.tensors[0].name.clone();
    rejected(&dir, "Duplicate tensor");
    let mut dir = fixture();
    dir.tensors[0].dimensions = vec![248320, 4096];
    rejected(&dir, "token_embd.weight");
    let mut dir = fixture();
    dir.tensors[2].kind = Q8_0;
    rejected(&dir, "output_norm.weight");
}
