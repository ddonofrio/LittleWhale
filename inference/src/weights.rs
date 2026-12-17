//! Placement of unmodified GGUF bytes in resident Metal buffers.

use std::{collections::HashMap, io};
use crate::gguf::Tensor;

/// Keep tensor bindings aligned independently of the Q8_0 row stride.
const ALIGNMENT: u64 = 256;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Placement {
    pub buffer: usize,
    pub offset: u64,
    pub source: u64,
    pub len: u64,
}

pub struct WeightPlan<'a> {
    buffers: Vec<u64>,
    placements: HashMap<&'a str, Placement>,
}

impl<'a> WeightPlan<'a> {
    /// Pack in the caller's execution order. Each tensor remains contiguous,
    /// so the shader only needs one weight binding per projection.
    /// Use the selected Metal device's maximum buffer length for the cap.
    pub fn new(
        tensors: impl IntoIterator<Item = &'a Tensor>,
        max_buffer_len: u64,
    ) -> io::Result<Self> {
        fn invalid(message: String) -> io::Error {
            io::Error::new(io::ErrorKind::InvalidInput, message)
        }
        let mut buffers: Vec<u64> = Vec::new();
        let mut placements = HashMap::new();
        for tensor in tensors {
            if tensor.bytes == 0 || tensor.bytes > max_buffer_len {
                return Err(invalid(format!("Tensor {} does not fit in a Metal buffer", tensor.name)));
            }
            if tensor.offset.checked_add(tensor.bytes).is_none() {
                return Err(invalid(format!("Tensor {} exceeds the source address range", tensor.name)));
            }
            let fits = buffers.last().and_then(|&used| {
                let start = used.checked_add(ALIGNMENT - 1)? & !(ALIGNMENT - 1);
                let end = start.checked_add(tensor.bytes)?;
                (end <= max_buffer_len).then_some((start, end))
            });
            let offset = if let Some((offset, end)) = fits {
                let last = buffers.len() - 1;
                buffers[last] = end;
                offset
            } else {
                buffers.push(tensor.bytes);
                0
            };
            let placement = Placement {
                buffer: buffers.len() - 1, offset, source: tensor.offset, len: tensor.bytes,
            };
            if placements.insert(tensor.name.as_str(), placement).is_some() {
                return Err(invalid(format!("Duplicate resident tensor {}", tensor.name)));
            }
        }
        Ok(Self { buffers, placements })
    }

    pub fn buffer_lengths(&self) -> &[u64] {
        &self.buffers
    }

    pub fn placement(&self, name: &str) -> Option<Placement> {
        self.placements.get(name).copied()
    }
}
