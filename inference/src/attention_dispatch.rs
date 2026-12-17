//! Rust-side Metal encoding sequence for one full-attention mixer.
//!
//! The caller owns resource allocation and tracks command-buffer completion.
//! All buffer ranges must be large enough, and the query, mixed and result
//! ranges must not overlap. The embedding/FFN and residual path are separate.

use std::{io, mem::size_of};
use crate::{
    attention_inputs::{KvSlot, ROTARY_PAIRS},
    metal::{Q8Dispatch, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP},
    qwen35::{KV_WIDTH, WIDTH},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Slice {
    pub buffer: usize,
    pub byte_offset: usize,
}

impl Slice {
    fn at(self, bytes: usize) -> io::Result<Self> {
        let byte_offset = self.byte_offset.checked_add(bytes).ok_or_else(invalid_range)?;
        Ok(Self { byte_offset, ..self })
    }
}

fn invalid_range() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, "Invalid full-attention buffer range or token position")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kernel { Q8MatVec, PrepareHeads, Attention }

/// Adapter contract for a serial Metal compute encoder. Set only the supplied
/// bindings, dispatch the exact geometry and propagate any backend error.
pub trait Encoder {
    fn dispatch(
        &mut self, kernel: Kernel, threadgroups: u32, threads_per_group: u32,
        buffers: &[Slice], inline: Option<(usize, &[u8])>,
    ) -> io::Result<()>;
    fn buffer_barrier(&mut self) -> io::Result<()>;
}

pub struct Weights {
    pub query_gate: Slice,
    pub key: Slice,
    pub value: Slice,
    pub query_norm: Slice,
    pub key_norm: Slice,
    pub output: Slice,
}

pub struct Workspace {
    pub input: Slice,
    pub query_gate: Slice,
    pub key_cache: Slice,
    pub value_cache: Slice,
    /// Position-major array of 32 packed (cos, sin) pairs per token.
    pub rotation_table: Slice,
    pub mixed: Slice,
    pub output: Slice,
}

pub struct AttentionDispatch {
    query: Q8Dispatch,
    kv: Q8Dispatch,
    output: Q8Dispatch,
    capacity: usize,
    epsilon_bytes: [u8; 4],
}

impl AttentionDispatch {
    pub fn new(capacity: usize, epsilon: f32) -> io::Result<Self> {
        if capacity == 0 || !epsilon.is_finite() || epsilon <= 0.0 {
            return Err(invalid_range());
        }
        KvSlot::new(capacity - 1, capacity).ok_or_else(invalid_range)?;
        Ok(Self {
            query: Q8Dispatch::new(2 * WIDTH as usize, WIDTH as usize)?,
            kv: Q8Dispatch::new(KV_WIDTH as usize, WIDTH as usize)?,
            output: Q8Dispatch::new(WIDTH as usize, WIDTH as usize)?,
            capacity,
            epsilon_bytes: epsilon.to_le_bytes(),
        })
    }

    /// Enqueue one token without waits or readback. The input is already
    /// normalized. The caller must enqueue positions in order and reset or
    /// discard the session if submission fails after a partial encode.
    pub fn encode(
        &self, encoder: &mut impl Encoder, weights: &Weights, work: &Workspace, position: usize,
    ) -> io::Result<()> {
        let slot = KvSlot::new(position, self.capacity).ok_or_else(invalid_range)?;
        let key = work.key_cache.at(slot.byte_offset)?;
        let value = work.value_cache.at(slot.byte_offset)?;
        let row_bytes = ROTARY_PAIRS * 2 * size_of::<f32>();
        let rotation = work.rotation_table.at(position.checked_mul(row_bytes).ok_or_else(invalid_range)?)?;
        let prefix = slot.prefix_tokens.to_le_bytes();

        Self::project(encoder, &self.query, weights.query_gate, work.input, work.query_gate)?;
        Self::project(encoder, &self.kv, weights.key, work.input, key)?;
        Self::project(encoder, &self.kv, weights.value, work.input, value)?;
        encoder.buffer_barrier()?;
        encoder.dispatch(
            Kernel::PrepareHeads, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP,
            &[work.query_gate, key, weights.query_norm, weights.key_norm, rotation],
            Some((5, &self.epsilon_bytes)),
        )?;
        encoder.buffer_barrier()?;
        encoder.dispatch(
            Kernel::Attention, 4, 128, &[work.query_gate, work.key_cache, work.value_cache, work.mixed],
            Some((4, &prefix)),
        )?;
        encoder.buffer_barrier()?;
        Self::project(encoder, &self.output, weights.output, work.mixed, work.output)?;
        encoder.buffer_barrier()
    }

    fn project(encoder: &mut impl Encoder, shape: &Q8Dispatch, weights: Slice, input: Slice, result: Slice)
        -> io::Result<()>
    {
        encoder.dispatch(
            Kernel::Q8MatVec, shape.threadgroups, shape.threads_per_group,
            &[weights, input, result], Some((3, &shape.params_bytes())),
        )
    }
}
