//! Experimental exact-candidate vocabulary projection for the supported Q8_0 head.
use std::io::{self, Read};

use crate::{
    metal::{Encoder, Kernel, Slice},
    output::Workspace,
    qwen35::{VOCABULARY, WIDTH},
};

pub(crate) const ENABLED: bool = !cfg!(feature = "batch-verify");
const ROWS: usize = VOCABULARY as usize;
const BLOCKS: usize = WIDTH as usize / 32;
const ROW_BYTES: usize = BLOCKS * 34;
const HIGH_BYTES: usize = ROWS * BLOCKS * 18;
pub(crate) const TILES: usize = ROWS.div_ceil(1024);
const BASE_BYTES: usize = ROWS * 16 + TILES * 32 + 48;
#[cfg(not(feature = "sampling"))]
pub(crate) const BYTES: usize = BASE_BYTES;
/// With `sampling`, the arena ends with one top area for the decode step.
#[cfg(feature = "sampling")]
pub(crate) const BYTES: usize = TOP_OFFSET + TOP_BYTES;
#[cfg(feature = "sampling")]
pub(crate) const TOP_OFFSET: usize = BASE_BYTES.div_ceil(256) * 256;

/// A top area of `select_top.metal`: header, 128 seed IDs, their exact
/// scores, then `TOP_CAP` (ID, score) pairs.
#[cfg(feature = "sampling")]
pub(crate) const TOP_BYTES: usize = TOP_LIST + TOP_CAP * 8;
#[cfg(feature = "sampling")]
const TOP_LIST: usize = 1040;
#[cfg(feature = "sampling")]
pub(crate) const TOP_CAP: usize = 1024;
/// Bytes of the per-tile candidates `lwie_vocab_seed_tile` writes: scores, then IDs.
#[cfg(feature = "sampling")]
pub(crate) const TILE_CANDIDATE_BYTES: usize = TILES * 32;

pub(crate) fn load(mut source: impl Read, destination: &mut [u8], norms: &mut [u8]) -> io::Result<()> {
    debug_assert_eq!(destination.len(), ROWS * ROW_BYTES);
    pack(&mut source, destination, norms, ROWS, BLOCKS)
}

fn pack(source: &mut impl Read, dest: &mut [u8], norms: &mut [u8], rows: usize, blocks: usize) -> io::Result<()> {
    let bad = || io::Error::new(io::ErrorKind::InvalidData, "Invalid vocabulary Q8_0 projection");
    if dest.len() != rows * blocks * 34 || norms.len() != rows * 8 {
        return Err(bad());
    }
    let (high, low) = dest.split_at_mut(rows * blocks * 18);
    let mut pad = vec![0; 256 * blocks * 34];
    for start in (0..rows).step_by(256) {
        let count = (rows - start).min(256);
        let slab = &mut pad[..count * blocks * 34];
        source.read_exact(slab)?;
        for (i, row) in slab.chunks_exact(blocks * 34).enumerate() {
            let r = start + i;
            let (mut residual, mut original) = (0.0, 0.0);
            for (b, block) in row.chunks_exact(34).enumerate() {
                let v = r * blocks + b;
                let scale_bits = u16::from_le_bytes([block[0], block[1]]);
                let sign = if scale_bits & 0x8000 == 0 { 1.0 } else { -1.0 };
                let frac = (scale_bits & 1023) as f64;
                let exponent = (scale_bits >> 10) & 31;
                let scale = match exponent {
                    31 => return Err(bad()),
                    0 => sign * frac * 2f64.powi(-24),
                    e => sign * (1024.0 + frac) * 2f64.powi(i32::from(e) - 25),
                };
                let ss = scale * scale;
                high[v * 18..v * 18 + 2].copy_from_slice(&block[..2]);
                let (mut err2, mut orig2) = (0, 0);
                for (j, pair) in block[2..].chunks_exact(2).enumerate() {
                    let a = pair[0] ^ 128;
                    let b = pair[1] ^ 128;
                    high[v * 18 + 2 + j] = (a >> 4) | (b & 240);
                    low[v * 16 + j] = (a & 15) | ((b & 15) << 4);
                    let e = i32::from(a & 15) * 2 - 15;
                    let f = i32::from(b & 15) * 2 - 15;
                    err2 += e * e + f * f;
                    let x = i32::from(pair[0] as i8);
                    let y = i32::from(pair[1] as i8);
                    orig2 += x * x + y * y;
                }
                residual += f64::from(err2) * 0.25 * ss;
                original += f64::from(orig2) * ss;
            }
            // Inflating the FP64 sum covers the rounding of the 128 addends.
            for (j, squared) in [residual, original].into_iter().enumerate() {
                let upper = ((squared * 1.000000000001).sqrt() as f32).next_up();
                let offset = r * 8 + j * 4;
                norms[offset..offset + 4].copy_from_slice(&upper.to_le_bytes());
            }
        }
    }
    Ok(())
}

pub(crate) fn encode(
    encoder: &mut impl Encoder, weights: Slice, work: &Workspace, arena: Slice,
) -> io::Result<()> {
    let at = |byte_offset| Slice { byte_offset, ..arena };
    let other = Slice { byte_offset: weights.byte_offset + HIGH_BYTES, ..weights };
    let bounds = at(ROWS * 8);
    let partial = at(ROWS * 12);
    let scores = at(ROWS * 16);
    let indices = at(ROWS * 16 + TILES * 16);
    let seed = at(ROWS * 16 + TILES * 32);
    let exact = at(seed.byte_offset + 16);
    let norm = at(exact.byte_offset + 16);
    let mut launch = |kernel, count, buffers: &[Slice]| {
        encoder.dispatch(kernel, count, 128, buffers, None)?;
        encoder.buffer_barrier()
    };
    launch(Kernel::VocabNorm, 1, &[work.normalized, norm])?;
    launch(Kernel::VocabHigh, (ROWS / 4) as u32, &[weights, work.normalized, arena, partial, bounds, norm])?;
    launch(Kernel::VocabSeedTile, TILES as u32, &[partial, scores, indices])?;
    launch(Kernel::VocabSeedAll, 1, &[scores, indices, seed])?;
    launch(Kernel::VocabExactSeed, 1, &[weights, other, work.normalized, seed, exact])?;
    launch(Kernel::VocabExactKept, (ROWS / 4) as u32, &[weights, other, work.normalized, bounds, exact, work.logits])
}

/// The exact top `k` candidates of the decode step for the sampler: the
/// pruned projection of `encode`, seeded with the `k` best tile candidates
/// by high-plane score instead of four, so that every row that can be among
/// the `k` highest exact scores is computed exactly, and each kept row at or
/// above the smallest exact seed score (the area's cutoff) is appended to
/// the top area.
#[cfg(feature = "sampling")]
pub(crate) fn encode_top(
    encoder: &mut impl Encoder, weights: Slice, work: &Workspace, arena: Slice, k: usize,
) -> io::Result<()> {
    let at = |byte_offset| Slice { byte_offset, ..arena };
    let partial = at(ROWS * 12);
    let norm = at(ROWS * 16 + TILES * 32 + 32);
    encoder.dispatch(Kernel::VocabNorm, 1, 128, &[work.normalized, norm], None)?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::VocabHigh, (ROWS / 4) as u32, 128,
        &[weights, work.normalized, arena, partial, at(ROWS * 8), norm], None)?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::VocabSeedTile, TILES as u32, 128, &[partial, at(ROWS * 16), at(ROWS * 16 + TILES * 16)], None)?;
    encoder.buffer_barrier()?;
    encode_top_refine(encoder, weights, work, arena, k)
}

/// The second half of `encode_top` alone, with `k` seeds: after a completed
/// `encode_top` over the same vector, whose high-plane scores, bounds and
/// tile candidates are still in the arena, select again with more seeds.
#[cfg(feature = "sampling")]
pub(crate) fn encode_top_refine(
    encoder: &mut impl Encoder, weights: Slice, work: &Workspace, arena: Slice, k: usize,
) -> io::Result<()> {
    let at = |byte_offset| Slice { byte_offset, ..arena };
    let other = Slice { byte_offset: weights.byte_offset + HIGH_BYTES, ..weights };
    let (bounds, scores, indices, top) = (at(ROWS * 8), at(ROWS * 16), at(ROWS * 16 + TILES * 16), at(TOP_OFFSET));
    let k = check_k(k)?;
    let kb = (k as u32).to_le_bytes();
    encoder.dispatch(Kernel::TopRank, 1, 1024, &[scores, indices, top], Some((3, &kb)))?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::TopExactSeed, k.div_ceil(4) as u32, 128, &[weights, other, work.normalized, top], None)?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::TopCutoff, 1, 128, &[top], Some((1, &kb)))?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::TopExactKept, (ROWS / 4) as u32, 128,
        &[weights, other, work.normalized, bounds, top, work.logits], None)?;
    encoder.buffer_barrier()
}

/// The exact top `k` candidates of a full score vector into the top area
/// `top`, with `tiles` (`TILE_CANDIDATE_BYTES`) as scratch: each tile's four
/// best, the `k`-th best of those as the cutoff, then every score at or above it.
#[cfg(feature = "sampling")]
pub(crate) fn encode_top_full(encoder: &mut impl Encoder, logits: Slice, tiles: Slice, top: Slice, k: usize)
    -> io::Result<()>
{
    let k = check_k(k)?;
    let indices = Slice { byte_offset: tiles.byte_offset + TILES * 16, ..tiles };
    encoder.dispatch(Kernel::VocabSeedTile, TILES as u32, 128, &[logits, tiles, indices], None)?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::TopRank, 1, 1024, &[tiles, indices, top], Some((3, &(k as u32).to_le_bytes())))?;
    encoder.buffer_barrier()?;
    encoder.dispatch(Kernel::TopCompact, ROWS.div_ceil(256) as u32, 256, &[logits, top], None)?;
    encoder.buffer_barrier()
}

#[cfg(feature = "sampling")]
fn check_k(k: usize) -> io::Result<usize> {
    if k == 0 || k > crate::sample::MAX_CANDIDATES {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "Unsupported number of candidates"));
    }
    Ok(k)
}

/// The candidates of a completed top area, in the sampler's order, the
/// best `k`, with the area's cutoff (every score not listed is below it);
/// `None` when more scores reached the cutoff than the list holds.
#[cfg(feature = "sampling")]
pub(crate) fn read_top(area: &[u8], k: usize) -> Option<(Vec<crate::sample::Candidate>, f32)> {
    let word = |at: usize| u32::from_le_bytes(area[at..at + 4].try_into().unwrap());
    let count = word(4) as usize;
    if count > TOP_CAP { return None; }
    let list = (0..count).map(|i| (word(TOP_LIST + i * 8), f32::from_bits(word(TOP_LIST + i * 8 + 4)))).collect();
    Some((crate::sample::top(list, k), f32::from_bits(word(0))))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_signed_byte_values_survive_the_plane_roundtrip() {
        let mut packed = Vec::new();
        for b in 0..8 {
            packed.extend([0, 60]); // binary16: 1.0
            packed.extend((b * 32..(b + 1) * 32).map(|w| w as u8));
        }
        let mut dest = vec![0; packed.len()];
        let mut norms = [0; 16];
        pack(&mut &packed[..], &mut dest, &mut norms, 2, 4).unwrap();
        for b in 0..8 {
            assert_eq!(dest[b * 18..][..2], [0, 60]);
            for i in 0..32 {
                let shift = (i % 2) * 4;
                let hi = (dest[b * 18 + 2 + i / 2] >> shift) & 15;
                let lo = (dest[8 * 18 + b * 16 + i / 2] >> shift) & 15;
                assert_eq!((hi << 4 | lo) ^ 128, packed[b * 34 + 2 + i]);
            }
        }
        for r in 0..2 {
            let mut err = 0.0;
            let mut sum = 0.0;
            for b in 0..4 {
                for &w in &packed[(r * 4 + b) * 34 + 2..][..32] {
                    let v = f64::from(w as i8);
                    let d = f64::from((w ^ 128) & 15) - 7.5;
                    err += d * d;
                    sum += v * v;
                }
            }
            for (j, target) in [err, sum].into_iter().enumerate() {
                let stored = f32::from_le_bytes(norms[r*8+j*4..][..4].try_into().unwrap());
                assert!(f64::from(stored) >= target.sqrt());
            }
        }
    }
    #[test]
    fn a_nonfinite_scale_is_refused() {
        let mut block = [0; 34];
        block[..2].copy_from_slice(&0x7c00u16.to_le_bytes());
        assert_eq!(pack(&mut &block[..], &mut [0;34], &mut [0;8], 1, 1).unwrap_err().kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn arena_keeps_all_dispatch_inputs_disjoint() {
        assert_eq!(HIGH_BYTES + ROWS * BLOCKS * 16, ROWS * ROW_BYTES);
        assert_eq!(BYTES % 16, 0);
    }
}
