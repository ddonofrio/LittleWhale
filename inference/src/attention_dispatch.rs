//! Rust-side Metal encoding sequence for one full-attention mixer.
//!
//! The caller owns resource allocation and tracks command-buffer completion.
//! All buffer ranges must be large enough, and the query, mixed and result
//! ranges must not overlap. The embedding/FFN and residual path are separate.

use std::{io, mem::size_of};
use crate::{
    attention_inputs::{KV_FP16_ENABLED, KvSlot, ROTARY_PAIRS},
    metal::{project_q8, Q8Dispatch, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP},
    qwen35::{KV_WIDTH, WIDTH},
};

pub use crate::metal::{Encoder, Kernel, Slice};

/// Select the cache reader independently of the maximum context allocation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum KvSharing {
    Off,
    Always,
    Auto(std::num::NonZeroU32),
}

impl KvSharing {
    pub const DEFAULT_THRESHOLD: u32 = 2048;

    pub fn auto() -> Self {
        Self::Auto(std::num::NonZeroU32::new(Self::DEFAULT_THRESHOLD).unwrap())
    }

    fn kernel(self, _tokens: u32) -> Kernel {
        #[cfg(feature = "kv-shared")]
        match self {
            Self::Always => return Kernel::AttentionShared,
            Self::Auto(threshold) if _tokens >= threshold.get() => return Kernel::AttentionShared,
            _ => {}
        }
        Kernel::Attention
    }
}

impl Default for KvSharing {
    fn default() -> Self {
        if cfg!(feature = "kv-shared") { Self::auto() } else { Self::Off }
    }
}

impl std::str::FromStr for KvSharing {
    type Err = io::Error;

    fn from_str(value: &str) -> io::Result<Self> {
        match value {
            "off" => Ok(Self::Off),
            "always" => Ok(Self::Always),
            "auto" => Ok(Self::auto()),
            _ => value.strip_prefix("auto:").and_then(|n| n.parse().ok()).map(Self::Auto)
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput,
                    "LWIE_KV_SHARING must be off, always, auto, or auto:<positive threshold>")),
        }
    }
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
    kv_sharing: KvSharing,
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
            kv_sharing: KvSharing::default(),
        })
    }

    pub(crate) fn set_kv_sharing(&mut self, policy: KvSharing) -> io::Result<()> {
        if !cfg!(feature = "kv-shared") && policy != KvSharing::Off {
            return Err(io::Error::new(io::ErrorKind::Unsupported, "Shared attention requires the kv-shared Cargo feature"));
        }
        self.kv_sharing = policy;
        Ok(())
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
        project_q8(encoder, &self.query, weights.query_gate, work.input, work.query_gate)?;
        // Half slots cannot be destinations of the FP32 matvec. Stage
        // K and V in the existing output and mixed ranges before they
        // take their normal roles in the same attention schedule.
        let (key_projection, value_projection) = if KV_FP16_ENABLED {
            (work.output, work.mixed)
        } else {
            (key, value)
        };
        project_q8(encoder, &self.kv, weights.key, work.input, key_projection)?;
        project_q8(encoder, &self.kv, weights.value, work.input, value_projection)?;
        encoder.buffer_barrier()?;
        self.mix_projected(encoder, weights, work, position)?;
        project_q8(encoder, &self.output, weights.output, work.mixed, work.output)?;
        encoder.buffer_barrier()
    }
    /// Q/G, K and V are already projected. Normalize the current Q/K and
    /// read exactly the causal prefix, even if later slots are populated.
    pub(crate) fn mix_projected(
        &self, encoder: &mut impl Encoder, weights: &Weights, work: &Workspace, position: usize,
    ) -> io::Result<()> {
        let slot = KvSlot::new(position, self.capacity).ok_or_else(invalid_range)?;
        let key = work.key_cache.at(slot.byte_offset)?;
        let row_bytes = ROTARY_PAIRS * 2 * size_of::<f32>();
        let rotation = work.rotation_table.at(position.checked_mul(row_bytes).ok_or_else(invalid_range)?)?;
        let prefix = slot.prefix_tokens.to_le_bytes();
        let key_projection = if KV_FP16_ENABLED { work.output } else { key };
        encoder.dispatch(
            Kernel::PrepareHeads, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP,
            &[work.query_gate, key_projection, weights.query_norm, weights.key_norm, rotation],
            Some((5, &self.epsilon_bytes)),
        )?;
        encoder.buffer_barrier()?;
        #[allow(unused_mut)]
        let mut kernel = self.kv_sharing.kernel(slot.prefix_tokens);
        #[cfg(feature = "kv-fp16")]
        if KV_FP16_ENABLED {
            let value = work.value_cache.at(slot.byte_offset)?;
            encoder.dispatch(Kernel::PackKvF16, 2, 128, &[work.output, work.mixed, key, value], None)?;
            encoder.buffer_barrier()?;
            kernel = if kernel == Kernel::Attention { Kernel::AttentionF16 } else { Kernel::AttentionSharedF16 };
        }
        encoder.dispatch(
            kernel, 4, 128, &[work.query_gate, work.key_cache, work.value_cache, work.mixed],
            Some((4, &prefix)),
        )?;
        encoder.buffer_barrier()
    }

}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_parse_and_reject_invalid_thresholds() {
        assert_eq!("auto".parse::<KvSharing>().unwrap(), KvSharing::auto());
        assert_eq!("always".parse::<KvSharing>().unwrap(), KvSharing::Always);
        assert_eq!("off".parse::<KvSharing>().unwrap(), KvSharing::Off);
        for bad in ["auto:0", "auto:", "auto:-1", "auto:4294967296", "fast"] {
            assert!(bad.parse::<KvSharing>().is_err(), "{bad}");
        }
    }

    #[cfg(feature = "kv-shared")]
    #[test]
    fn modes_use_the_visible_prefix_including_the_current_token() {
        let auto=KvSharing::auto();
        assert_eq!(auto.kernel(2047), Kernel::Attention);
        assert_eq!(auto.kernel(2048), Kernel::AttentionShared);
        let custom="auto:1900".parse::<KvSharing>().unwrap();
        assert_eq!(custom.kernel(1899), Kernel::Attention);
        assert_eq!(custom.kernel(1900), Kernel::AttentionShared);
        assert_eq!(KvSharing::Always.kernel(1), Kernel::AttentionShared);
        assert_eq!(KvSharing::Off.kernel(u32::MAX), Kernel::Attention);
    }
}
