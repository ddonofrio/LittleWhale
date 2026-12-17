#include <metal_stdlib>
using namespace metal;

struct LwieFfnParams { uint rows; uint blocks; };

inline float lwie_ffn_q8_scale(device const uchar *block) {
    const ushort raw = ushort(ushort(block[0]) | (ushort(block[1]) << 8));
    return float(as_type<half>(raw));
}

// A SIMD32 computes one gate/up row pair. Read each activation once per
// pair and store only SiLU(gate) * up, already ready for the down projection.
kernel void lwie_ffn_gate_up(
    device const uchar *gate [[buffer(0)]],
    device const uchar *up [[buffer(1)]],
    device const float *input [[buffer(2)]],
    device float *activated [[buffer(3)]],
    constant LwieFfnParams &params [[buffer(4)]],
    uint group [[threadgroup_position_in_grid]],
    uint simd_group [[simdgroup_index_in_threadgroup]],
    uint lane [[thread_index_in_simdgroup]]
) {
    const uint row = group * 4 + simd_group;
    if (row >= params.rows) return;
    const ulong base = ulong(row) * ulong(params.blocks) * 34;
    float g = 0.0f, u = 0.0f;
    const uint chunk = (lane & 3u) * 8;
    for (uint block = lane >> 2; block < params.blocks; block += 8) {
        const ulong offset = base + ulong(block) * 34;
        device const uchar *g_block = gate + offset;
        device const uchar *u_block = up + offset;
        float g_local = 0.0f, u_local = 0.0f;
        #pragma unroll
        for (uint i = 0; i < 8; ++i) {
            const float x = input[ulong(block) * 32 + chunk + i];
            g_local = fma(float(as_type<char>(g_block[2 + chunk + i])), x, g_local);
            u_local = fma(float(as_type<char>(u_block[2 + chunk + i])), x, u_local);
        }
        g = fma(g_local, lwie_ffn_q8_scale(g_block), g);
        u = fma(u_local, lwie_ffn_q8_scale(u_block), u);
    }
    const float g_dot = simd_sum(g), u_dot = simd_sum(u);
    if (lane == 0) {
        const float t = exp(-abs(g_dot));
        const float silu = (g_dot >= 0.0f ? g_dot : g_dot * t) / (1.0f + t);
        activated[row] = silu * u_dot;
    }
}
