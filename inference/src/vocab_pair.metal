// Two consecutive normalized vectors share each high-plane read. A SIMD
// group reuses each activation fragment for two adjacent vocabulary rows.
constant uint LWIE_PAIR_WIDTH = 4096;
constant LwieSpecParams LWIE_PAIR_PARAMS = { 248320, 128, 4096, 248320 };

kernel void lwie_pair_high(device const uchar *high [[buffer(0)]], device const float *x [[buffer(1)]],
    device const float2 *norms [[buffer(2)]], device float *proxy [[buffer(3)]],
    device float *bounds [[buffer(4)]], device const float *xn [[buffer(5)]],
    uint group [[threadgroup_position_in_grid]], uint sg [[simdgroup_index_in_threadgroup]],
    uint simds [[simdgroups_per_threadgroup]], uint lane [[thread_index_in_simdgroup]]) {
    const uint first = (group * simds + sg) * 2;
    if (xn[0] < 0 || xn[1] < 0) {
        if (lane == 0) for (uint r = 0; r < 2; ++r) {
            const uint row = first + r;
            proxy[row] = proxy[LWIE_HEAD_ROWS + row] = 0;
            bounds[row] = bounds[LWIE_HEAD_ROWS + row] = INFINITY;
        }
        return;
    }
    const uint chunk = lane & 3;
    const uint word = 1 + chunk * 2;
    float2 totals[2] = {0, 0};
    for (uint b = lane >> 2; b < LWIE_HEAD_BLOCKS; b += 8) {
        const uint i = b * 32 + chunk * 8;
        float2 xs[8];
        #pragma unroll
        for (uint k = 0; k < 8; ++k) xs[k] = float2(x[i + k], x[LWIE_PAIR_WIDTH + i + k]);
        #pragma unroll
        for (uint r = 0; r < 2; ++r) {
            const uint block = (first + r) * LWIE_HEAD_BLOCKS + b;
            const device ushort *h = (const device ushort *)(high + ulong(block) * 18);
            const float scale = float(as_type<half>(h[0]));
            const uint bits = uint(h[word]) | (uint(h[word + 1]) << 16);
            float2 dot = 0;
            #pragma unroll
            for (uint k = 0; k < 8; ++k) {
                const float q = float((bits >> (k * 4)) & 15) * 16.0f - 120.5f;
                dot = fma(float2(q), xs[k], dot);
            }
            totals[r] = fma(dot, float2(scale), totals[r]);
        }
    }
    #pragma unroll
    for (uint r = 0; r < 2; ++r) {
        const float2 score = simd_sum(totals[r]);
        if (lane == 0) {
            // Same reduction and outward margin as the single-column filter.
            const uint row = first + r;
            const float2 norm = norms[row];
            for (uint t = 0; t < 2; ++t) {
                const uint i = row + LWIE_HEAD_ROWS * t;
                proxy[i] = score[t];
                bounds[i] = score[t] + xn[t] * (norm.x + 0.00005f * (norm.x + norm.y)) + 0.002f;
            }
        }
    }
}

// Any exact score is a valid lower bound for its own column's maximum.
kernel void lwie_pair_seed(device const uchar *high [[buffer(0)]], device const uchar *low [[buffer(1)]],
    device const float *x [[buffer(2)]], device const uint *ids [[buffer(3)]],
    device float *cutoff [[buffer(4)]], uint sg [[simdgroup_index_in_threadgroup]],
    uint lane [[thread_index_in_simdgroup]]) {
    const float score = ids[sg] < LWIE_HEAD_ROWS
        ? lwie_vocab_dot(high, low, x + sg * LWIE_PAIR_WIDTH, ids[sg], lane) : -INFINITY;
    if (lane == 0) cutoff[sg] = score;
}

kernel void lwie_pair_exact(device const uchar *high [[buffer(0)]], device const uchar *low [[buffer(1)]],
    device const float *x [[buffer(2)]], device const float *bounds [[buffer(3)]],
    device const float2 *cutoff [[buffer(4)]], device float *y [[buffer(5)]],
    uint group [[threadgroup_position_in_grid]], uint sg [[simdgroup_index_in_threadgroup]],
    uint lane [[thread_index_in_simdgroup]]) {
    const uint row = group * 4 + sg;
    const float2 scores = *cutoff;
    const bool finite = all((as_type<uint2>(scores) & 0x7fffffffu) < 0x7f800000u);
    // Keep ties for the final smallest-ID reduction. Any unsafe column
    // forces the exact dot on both sides of the shared weight read.
    if (finite && bounds[row] < scores.x && bounds[LWIE_HEAD_ROWS + row] < scores.y) {
        if (lane == 0) y[row] = y[LWIE_HEAD_ROWS + row] = -INFINITY;
        return;
    }
    const LwieSpecVocab weights { high, low, row, LWIE_HEAD_BLOCKS };
    const auto sums = lwie_spec_core<2, 1, 0>(weights, x, LWIE_PAIR_PARAMS, lane);
    lwie_spec_store<2, 1>(sums, y, LWIE_PAIR_PARAMS, row, lane);
}
