use std::io;
use lwie::attention_dispatch::{AttentionDispatch, Encoder, Kernel, Slice, Weights, Workspace};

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
                 output: buf(13) })
}

#[test]
fn two_positions_bind_the_current_slot_and_preserve_the_base_cache_addresses() {
    use Call::{Barrier, Dispatch};
    use Kernel::{Attention, PrepareHeads, Q8MatVec};
    use lwie::attention_inputs::{KV_FP16_ENABLED, KV_SLOT_BYTES};
    let (weights, work) = fixture();
    let epsilon = 1e-6_f32;
    let plan = AttentionDispatch::new(3, epsilon).unwrap();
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
