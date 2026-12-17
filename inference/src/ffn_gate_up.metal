#include <metal_stdlib>
using namespace metal;

struct LwieFfnParams { uint rows; uint blocks; };

inline float lwie_ffn_q8_scale(device const uchar *block, uint lane) {
    float scale = 0.0f;
    if (lane == 0) {
        const ushort raw = ushort(ushort(block[0]) | (ushort(block[1]) << 8));
        scale = float(as_type<half>(raw));
    }
    return simd_broadcast(scale, 0);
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
    for (uint block = 0; block < params.blocks; ++block) {
        const ulong offset = base + ulong(block) * 34;
        device const uchar *g_block = gate + offset;
        device const uchar *u_block = up + offset;
        const float x = input[ulong(block) * 32 + lane];
        const float g_scale = lwie_ffn_q8_scale(g_block, lane);
        const float u_scale = lwie_ffn_q8_scale(u_block, lane);
        g = fma(float(as_type<char>(g_block[2 + lane])) * g_scale, x, g);
        u = fma(float(as_type<char>(u_block[2 + lane])) * u_scale, x, u);
    }
    const float g_dot = simd_sum(g), u_dot = simd_sum(u);
    if (lane == 0) {
        const float t = exp(-abs(g_dot));
        const float silu = (g_dot >= 0.0f ? g_dot : g_dot * t) / (1.0f + t);
        activated[row] = silu * u_dot;
    }
}
