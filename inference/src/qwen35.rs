//! Binds the exact OmniCoder-9B text tensor schema without accessing weights.
use crate::gguf::{Directory, Tensor, TensorType};
use std::{collections::HashMap, error::Error, fmt};

#[derive(Debug, PartialEq, Eq)]
pub struct LayoutError(pub String);
impl fmt::Display for LayoutError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(&self.0)
    }
}
impl Error for LayoutError {}

pub struct Common<'a> {
    pub norm: &'a Tensor,
    pub post_attention_norm: &'a Tensor,
    pub ffn_gate: &'a Tensor,
    pub ffn_up: &'a Tensor,
    pub ffn_down: &'a Tensor,
}

pub enum Mixer<'a> {
    Recurrent {
        qkv: &'a Tensor, gate: &'a Tensor, convolution: &'a Tensor,
        dt_bias: &'a Tensor, a: &'a Tensor, alpha: &'a Tensor,
        beta: &'a Tensor, norm: &'a Tensor, output: &'a Tensor,
    },
    Attention {
        q: &'a Tensor, k: &'a Tensor, v: &'a Tensor, output: &'a Tensor,
        q_norm: &'a Tensor, k_norm: &'a Tensor,
    },
}

pub struct Layer<'a> {
    pub common: Common<'a>,
    pub mixer: Mixer<'a>,
}

pub struct ModelLayout<'a> {
    pub embedding: &'a Tensor,
    pub output_norm: &'a Tensor,
    pub output: &'a Tensor,
    pub layers: Vec<Layer<'a>>,
}

pub const WIDTH: u64 = 4096;
pub const VOCABULARY: u64 = 248_320;
pub const LAYERS: usize = 32;
pub const FFN: u64 = 12_288;
pub const HEAD: u64 = 256;
pub const KV_WIDTH: u64 = 1024;
pub const RECURRENT_QKV: u64 = 8192;
pub const RECURRENT_HEAD: u64 = 128;
pub const RECURRENT_RANK: u64 = 32;

fn take<'a>(
    tensors: &mut HashMap<&'a str, &'a Tensor>,
    name: &str,
    dimensions: &[u64],
    kind: TensorType,
) -> Result<&'a Tensor, LayoutError> {
    let tensor = tensors.remove(name).ok_or_else(|| LayoutError(format!("Missing tensor {name}")))?;
    if tensor.dimensions.as_slice() != dimensions || tensor.kind != kind {
        return Err(LayoutError(format!(
            "Tensor {name} has {:?} {:?}; expected {:?} {kind:?}",
            tensor.dimensions, tensor.kind, dimensions,
        )));
    }
    Ok(tensor)
}

/// Identifies each tensor once and rejects layouts not matching the first supported artifact.
pub fn bind(directory: &Directory) -> Result<ModelLayout<'_>, LayoutError> {
    use TensorType::{F32, Q8_0};
    let mut inputs = HashMap::with_capacity(directory.tensors.len());
    for tensor in &directory.tensors {
        if inputs.insert(tensor.name.as_str(), tensor).is_some() {
            return Err(LayoutError(format!("Duplicate tensor {}", tensor.name)));
        }
    }

    let embedding = take(&mut inputs, "token_embd.weight", &[WIDTH, VOCABULARY], Q8_0)?;
    let output_norm = take(&mut inputs, "output_norm.weight", &[WIDTH], F32)?;
    let output = take(&mut inputs, "output.weight", &[WIDTH, VOCABULARY], Q8_0)?;
    let mut layers = Vec::with_capacity(LAYERS);

    for index in 0..LAYERS {
        let mut get = |suffix: &str, dimensions: &[u64], kind| {
            take(&mut inputs, &format!("blk.{index}.{suffix}"), dimensions, kind)
        };
        let common = Common {
            norm: get("attn_norm.weight", &[WIDTH], F32)?,
            post_attention_norm: get("post_attention_norm.weight", &[WIDTH], F32)?,
            ffn_gate: get("ffn_gate.weight", &[WIDTH, FFN], Q8_0)?,
            ffn_up: get("ffn_up.weight", &[WIDTH, FFN], Q8_0)?,
            ffn_down: get("ffn_down.weight", &[FFN, WIDTH], Q8_0)?,
        };
        let mixer = if index % 4 == 3 {
            Mixer::Attention {
                q: get("attn_q.weight", &[WIDTH, WIDTH * 2], Q8_0)?,
                k: get("attn_k.weight", &[WIDTH, KV_WIDTH], Q8_0)?,
                v: get("attn_v.weight", &[WIDTH, KV_WIDTH], Q8_0)?,
                output: get("attn_output.weight", &[WIDTH, WIDTH], Q8_0)?,
                q_norm: get("attn_q_norm.weight", &[HEAD], F32)?,
                k_norm: get("attn_k_norm.weight", &[HEAD], F32)?,
            }
        } else {
            Mixer::Recurrent {
                qkv: get("attn_qkv.weight", &[WIDTH, RECURRENT_QKV], Q8_0)?,
                gate: get("attn_gate.weight", &[WIDTH, WIDTH], Q8_0)?,
                convolution: get("ssm_conv1d.weight", &[4, RECURRENT_QKV], F32)?,
                dt_bias: get("ssm_dt.bias", &[RECURRENT_RANK], F32)?,
                a: get("ssm_a", &[RECURRENT_RANK], F32)?,
                alpha: get("ssm_alpha.weight", &[WIDTH, RECURRENT_RANK], Q8_0)?,
                beta: get("ssm_beta.weight", &[WIDTH, RECURRENT_RANK], Q8_0)?,
                norm: get("ssm_norm.weight", &[RECURRENT_HEAD], F32)?,
                output: get("ssm_out.weight", &[WIDTH, WIDTH], Q8_0)?,
            }
        };
        layers.push(Layer { common, mixer });
    }
    if let Some(name) = inputs.keys().min() {
        return Err(LayoutError(format!("Unexpected tensor {name}")));
    }
    Ok(ModelLayout { embedding, output_norm, output, layers })
}
