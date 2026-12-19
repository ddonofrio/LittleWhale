use std::io;
use lwie::attention_dispatch::{AttentionDispatch, AttentionPath, Encoder, Kernel, Slice, Weights, Workspace};

#[derive(Debug, PartialEq, Eq)]
enum Call {
    Dispatch(Kernel, u32, u32, Vec<Slice>, Option<(usize, Vec<u8>)>),
    Barrier,
}

#[derive(Default)]
struct Log(Vec<Call>);
impl Encoder for Log {
    fn dispatch(&mut self, k: Kernel, groups: u32, lanes: u32, buffers: &[Slice],
                inline: Option<(usize, &[u8])>) -> io::Result<()> {
        self.0.push(Call::Dispatch(k, groups, lanes, buffers.to_vec(),
                                   inline.map(|(i, b)| (i, b.to_vec()))));
        Ok(())
    }
    fn buffer_barrier(&mut self) -> io::Result<()> {
        self.0.push(Call::Barrier);
        Ok(())
    }
}

fn buf(buffer: usize) -> Slice { at(buffer, 0) }
fn at(buffer: usize, byte_offset: usize) -> Slice { Slice { buffer, byte_offset } }
fn fixture() -> (Weights, Workspace) {
    (Weights { query_gate: buf(1), key: buf(2), value: buf(3), query_norm: buf(4),
               key_norm: buf(5), output: buf(6) },
     Workspace { input: buf(7), query_gate: buf(8), key_cache: at(9, 256),
                 value_cache: at(10, 512), rotation_table: at(11, 256), mixed: buf(12),
                 output: buf(13),
                 #[cfg(feature = "attention-chunked")]
                 partials: at(14, 1024) })
}

#[test]
fn two_positions_bind_the_current_slot_and_preserve_the_base_cache_addresses() {
    use Call::{Barrier, Dispatch};
    use Kernel::{Attention, PrepareHeads, Q8MatVec};
    use lwie::attention_inputs::{KV_FP16_ENABLED, KV_SLOT_BYTES};
    let (weights, work) = fixture();
    let epsilon = 1e-6_f32;
    let mut plan = AttentionDispatch::new(3, epsilon).unwrap();
    plan.set_attention_path(AttentionPath::Legacy).unwrap();
    let mut log = Log::default();
    for position in 0..2 {
        let start = log.0.len();
        plan.encode(&mut log, &weights, &work, position).unwrap();
        let k = at(9, 256 + KV_SLOT_BYTES * position);
        let v = at(10, 512 + KV_SLOT_BYTES * position);
        let params = |rows: u32| Some((3, [rows.to_le_bytes(), 128_u32.to_le_bytes()].concat()));
        let actual = &log.0[start..];
        #[allow(unused_mut)]
        let mut expected = vec![
            Dispatch(Q8MatVec, 2048, 128, vec![buf(1), buf(7), buf(8)], params(8192)),
            Dispatch(Q8MatVec, 256, 128, vec![buf(2), buf(7), k], params(1024)),
            Dispatch(Q8MatVec, 256, 128, vec![buf(3), buf(7), v], params(1024)),
            Barrier,
            Dispatch(PrepareHeads, 20, 32, vec![buf(8), k, buf(4), buf(5), at(11, 256 + 256 * position)],
                     Some((5, epsilon.to_le_bytes().to_vec()))),
            Barrier,
            Dispatch(Attention, 4, 128, vec![buf(8), at(9, 256), at(10, 512), buf(12)],
                     Some((4, ((position + 1) as u32).to_le_bytes().to_vec()))),
            Barrier,
            Dispatch(Q8MatVec, 1024, 128, vec![buf(6), buf(12), buf(13)], params(4096)),
            Barrier,
        ];
        #[cfg(feature = "kv-fp16")]
        if KV_FP16_ENABLED {
            expected[1] = Dispatch(Q8MatVec, 256, 128, vec![buf(2), buf(7), buf(13)], params(1024));
            expected[2] = Dispatch(Q8MatVec, 256, 128, vec![buf(3), buf(7), buf(12)], params(1024));
            expected[4] = Dispatch(PrepareHeads, 20, 32, vec![buf(8), buf(13), buf(4), buf(5), at(11, 256 + 256 * position)],
                                   Some((5, epsilon.to_le_bytes().to_vec())));
            expected[6] = Dispatch(Kernel::AttentionF16, 4, 128, vec![buf(8), at(9, 256), at(10, 512), buf(12)],
                                   Some((4, ((position + 1) as u32).to_le_bytes().to_vec())));
            expected.splice(6..6, [Dispatch(Kernel::PackKvF16, 2, 128, vec![buf(13), buf(12), k, v], None), Barrier]);
        }
        let _ = KV_FP16_ENABLED;
        assert_eq!(actual, expected);
    }
}

#[test]
fn invalid_position_and_overflow_do_not_encode_any_work() {
    let (weights, mut work) = fixture();
    let plan = AttentionDispatch::new(2, 1e-6).unwrap();
    let mut log = Log::default();
    assert!(plan.encode(&mut log, &weights, &work, 2).is_err());
    work.key_cache.byte_offset = usize::MAX - 3;
    assert!(plan.encode(&mut log, &weights, &work, 1).is_err());
    assert!(log.0.is_empty());
    assert!(AttentionDispatch::new(0, 1e-6).is_err());
    assert!(AttentionDispatch::new(2, f32::NAN).is_err());
}

#[test]
fn chunked_path_requires_its_feature() {
    let mut plan = AttentionDispatch::new(3, 1e-6).unwrap();
    assert_eq!(plan.set_attention_path(AttentionPath::Chunked).is_ok(), cfg!(feature = "attention-chunked"));
}

/// Kernel A covers every chunk and K/V head of the visible prefix; kernel B
/// follows only once the prefix spans more than one chunk.
#[cfg(feature = "attention-chunked")]
#[test]
fn chunked_reader_launches_one_group_per_chunk_and_head_and_merges_past_one_chunk() {
    use lwie::{attention_inputs::KV_FP16_ENABLED, metal::ATTENTION_CHUNK};
    let (weights, work) = fixture();
    let c = ATTENTION_CHUNK as usize;
    let plan = AttentionDispatch::new(3 * c + 1, 1e-6).unwrap();
    // The default reader runs the split kernels (bit-identical to the serial ones).
    let reader = if KV_FP16_ENABLED { Kernel::AttentionChunksSplitF16 } else { Kernel::AttentionChunksSplit };
    let partials = at(14, 1024);
    for (position, chunks) in [(0, 1), (c - 1, 1), (c, 2), (2 * c, 3), (3 * c, 4)] {
        let mut log = Log::default();
        plan.encode(&mut log, &weights, &work, position).unwrap();
        let tokens = (position + 1) as u32;
        let params = [tokens.to_le_bytes(), 1_u32.to_le_bytes()].concat();
        let start = log.0.iter().position(|call| matches!(call, Call::Dispatch(k, ..) if *k == reader)).unwrap();
        let mut expected = vec![
            Call::Dispatch(reader, 4 * chunks, 128, vec![buf(8), at(9, 256), at(10, 512), buf(12), partials],
                           Some((5, params.clone()))),
            Call::Barrier,
        ];
        if chunks > 1 {
            expected.push(Call::Dispatch(Kernel::AttentionMergeSplit, 16 * 4, 64, vec![buf(8), partials, buf(12)],
                                         Some((3, params.clone()))));
            expected.push(Call::Barrier);
        }
        assert_eq!(&log.0[start..start + expected.len()], &expected[..], "position {position}");
        assert!(matches!(log.0[start + expected.len()], Call::Dispatch(Kernel::Q8MatVec, ..)));
        assert!(!log.0.iter().any(|call| matches!(call, Call::Dispatch(Kernel::Attention, ..))));
    }
}

/// n rows in one launch: kernel A covers every row, chunk and K/V head up to
/// the block's last position; kernel B runs once the last row spans more than
/// one chunk. Invalid row counts and blocks past the capacity encode nothing.
#[cfg(feature = "attention-chunked")]
#[test]
fn chunked_rows_launch_every_row_chunk_and_head_of_the_block() {
    use lwie::{attention_dispatch::ATTENTION_MAX_ROWS, attention_inputs::KV_FP16_ENABLED, metal::ATTENTION_CHUNK};
    let (_, work) = fixture();
    let c = ATTENTION_CHUNK as usize;
    let capacity = 3000;
    let plan = AttentionDispatch::new(capacity, 1e-6).unwrap();
    // The default reader runs the split kernels (bit-identical to the serial ones).
    let reader = if KV_FP16_ENABLED { Kernel::AttentionChunksSplitF16 } else { Kernel::AttentionChunksSplit };
    let (queries, outputs, partials) = (buf(20), buf(21), at(14, 1024));
    for (start, rows) in [(0, 1), (0, 2), (10, 4), (c - 2, 4), (c, 8), (c - 8, 8), (capacity - 8, 8)] {
        let mut log = Log::default();
        plan.encode_chunked_rows(&mut log, &work, queries, outputs, start, rows).unwrap();
        let chunks = (start + rows).div_ceil(c) as u32;
        let params = [((start + 1) as u32).to_le_bytes(), (rows as u32).to_le_bytes()].concat();
        let mut expected = vec![
            Call::Dispatch(reader, rows as u32 * chunks * 4, 128,
                           vec![queries, at(9, 256), at(10, 512), outputs, partials], Some((5, params.clone()))),
            Call::Barrier,
        ];
        if chunks > 1 {
            expected.push(Call::Dispatch(Kernel::AttentionMergeSplit, rows as u32 * 16 * 4, 64,
                                         vec![queries, partials, outputs], Some((3, params.clone()))));
            expected.push(Call::Barrier);
        }
        assert_eq!(log.0, expected, "start {start}, rows {rows}");
    }
    let mut log = Log::default();
    for (start, rows) in [(0, 0), (0, ATTENTION_MAX_ROWS + 1), (capacity - 7, 8), (usize::MAX, 1)] {
        assert!(plan.encode_chunked_rows(&mut log, &work, queries, outputs, start, rows).is_err(), "{start} {rows}");
    }
    assert!(log.0.is_empty());
}

#[test]
fn prefill_attention_choice_parses_and_starts_the_block_products_at_its_threshold() {
    use lwie::attention_dispatch::PrefillAttention;
    use std::num::NonZeroU32;
    assert_eq!("query".parse::<PrefillAttention>().unwrap(), PrefillAttention::Query);
    assert_eq!("block".parse::<PrefillAttention>().unwrap(), PrefillAttention::Block);
    assert_eq!("auto".parse::<PrefillAttention>().unwrap(), PrefillAttention::default());
    assert_eq!("auto:500".parse::<PrefillAttention>().unwrap(), PrefillAttention::Auto(NonZeroU32::new(500).unwrap()));
    for bad in ["", "auto:0", "auto:", "Block", "on"] {
        assert!(bad.parse::<PrefillAttention>().is_err(), "{bad}");
    }
    let auto = PrefillAttention::default();
    assert!(!auto.block(PrefillAttention::DEFAULT_THRESHOLD - 1));
    assert!(auto.block(PrefillAttention::DEFAULT_THRESHOLD));
    assert!(PrefillAttention::Block.block(1) && !PrefillAttention::Query.block(u32::MAX));
}
