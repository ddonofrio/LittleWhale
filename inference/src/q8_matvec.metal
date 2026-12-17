#include <metal_stdlib>
using namespace metal;

struct Q8MatVecParams {
    uint rows;
    uint blocks;
};

// A SIMD group owns one output row. Every lane reads one signed byte from
// each contiguous Q8_0 block. No dense weights or intermediate rows are written.
// Launch with 128 threads per threadgroup and a SIMD width of 32.
kernel void lwie_q8_matvec(
    device const uchar *weights [[buffer(0)]],
    device const float *input [[buffer(1)]],
    device float *output [[buffer(2)]],
    constant Q8MatVecParams &params [[buffer(3)]],
    uint group [[threadgroup_position_in_grid]],
    uint simd_group [[simdgroup_index_in_threadgroup]],
    uint lane [[thread_index_in_simdgroup]]
) {
    const uint row = group * 4 + simd_group;
    if (row >= params.rows) {
        return;
    }
    const ulong row_base = ulong(row) * ulong(params.blocks) * 34;
    float sum = 0.0f;
    for (uint block = 0; block < params.blocks; ++block) {
        const ulong start = row_base + ulong(block) * 34;
        float scale = 0.0f;
        if (lane == 0) {
            const ushort raw = ushort(ushort(weights[start]) | (ushort(weights[start + 1]) << 8));
            scale = float(as_type<half>(raw));
        }
        scale = simd_broadcast(scale, 0);
        const float quant = float(as_type<char>(weights[start + 2 + lane]));
        sum = fma(quant * scale, input[ulong(block) * 32 + lane], sum);
    }
    const float result = simd_sum(sum);
    if (lane == 0) {
        output[row] = result;
    }
}
