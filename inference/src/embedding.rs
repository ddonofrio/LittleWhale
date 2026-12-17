//! Bind and unpack exactly one Q8_0 embedding row on the device.
use std::io;
use crate::{
    metal::{Encoder, Kernel, Slice},
    q8::{Q8_BYTES, Q8_VALUES},
    qwen35::{VOCABULARY, WIDTH},
};

const ROW_BYTES: usize = WIDTH as usize / Q8_VALUES * Q8_BYTES;

pub fn encode(
    encoder: &mut impl Encoder, weights: Slice, hidden: Slice, token: u32,
) -> io::Result<()> {
    let row = embedding_row(weights, token)?;
    encoder.dispatch(Kernel::Embedding, 32, 128, &[row, hidden], None)
}

/// The row remains packed in the resident table; its stride is 4,352 bytes.
pub fn embedding_row(mut weights: Slice, token: u32) -> io::Result<Slice> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid embedding token or offset");
    if u64::from(token) >= VOCABULARY {
        return Err(invalid());
    }
    let stride = (token as usize).checked_mul(ROW_BYTES).ok_or_else(invalid)?;
    weights.byte_offset = weights.byte_offset.checked_add(stride).ok_or_else(invalid)?;
    // Validate the exclusive end as well as the start.
    weights.byte_offset.checked_add(ROW_BYTES).ok_or_else(invalid)?;
    Ok(weights)
}
