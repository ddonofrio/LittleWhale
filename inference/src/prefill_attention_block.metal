#include <metal_stdlib>
#include <metal_tensor>
#include <MetalPerformancePrimitives/MetalPerformancePrimitives.h>
using namespace metal;
using namespace mpp::tensor_ops;

// Attention of a block of prompt positions as block products. One
// threadgroup takes R consecutive positions of the block and one K/V head:
// its 4R query rows (row = position * 4 + head in the group) read each
// chunk of C cached keys and values once, compute the chunk's scores as
// one matrix product, update each row's maximum and sum, and add the
// chunk's weighted values as a second product. Operands are FP16 (the
// queries and the weights are rounded to FP16; the cache is read as
// stored) and every product accumulates in FP32, as the FP16 prefill's
// projections do. Key j is visible to position i of the block iff
// j <= first + i; a later key gets weight 0 exactly, and keys after the
// threadgroup's last position are never read.
//
// Buffers: 0 the qkv plane (position stride 8,192 floats, head h's 256
// queries at h * 512, its 256 gates after them), 1 and 2 the K and V
// cache ([position][4 heads][256] in T), 3 the mixed plane (position
// stride 4,096 floats, head h at h * 256), 4 {first, n}.
// Grid: 4 * ceil(n / R) threadgroups of 128 threads; the K/V head is the
// fastest index, so the four heads of the same positions run together.

constant constexpr uint BLOCK_HEAD = 256;
constant constexpr uint BLOCK_THREADS = 128;

template<typename T, uint R, uint C>
static inline void prefill_attention_block(
    device const float *query_gate, device const T *keys, device const T *values,
    device float *output, constant uint2 &p, uint group, uint t,
    threadgroup half *qs, threadgroup float *scores, threadgroup half *weights,
    threadgroup float *stats, threadgroup uint *rescaled
) {
    constexpr uint ROWS = 4 * R;
    constexpr uint SPLIT = BLOCK_THREADS / ROWS;  // threads per row in the softmax
    constexpr uint SPAN = C / SPLIT;              // columns per thread
    static_assert(BLOCK_THREADS % ROWS == 0 && C % SPLIT == 0, "softmax split");
    static_assert(SPLIT <= 32 && (SPLIT & (SPLIT - 1)) == 0, "a row's threads share one SIMD group");
    const uint first = p.x, n = p.y;
    const uint kv = group % 4, p0 = group / 4 * R;
    const uint live = min(R, n - p0);
    // Keys visible to the threadgroup's last live position.
    const uint visible = first + p0 + live;
    threadgroup float *maximum = stats, *sum = stats + ROWS, *scale = stats + 2 * ROWS;

    // Stage the queries as FP16; rows past the block are zero.
    for (uint i = t; i < ROWS * BLOCK_HEAD / 4; i += BLOCK_THREADS) {
        const uint row = i / (BLOCK_HEAD / 4), col = i % (BLOCK_HEAD / 4) * 4;
        const uint position = row / 4, head = kv * 4 + row % 4;
        float4 q = 0.0f;
        if (position < live) {
            q = *(device const float4 *)(query_gate + (p0 + position) * 8192 + head * 512 + col);
        }
        *(threadgroup half4 *)(qs + row * BLOCK_HEAD + col) = half4(q);
    }
    if (t < ROWS) { maximum[t] = -INFINITY; sum[t] = 0.0f; }
    threadgroup_barrier(mem_flags::mem_threadgroup);

    auto Q = tensor(qs, dextents<int, 2>(BLOCK_HEAD, ROWS), array<int, 2>{1, BLOCK_HEAD});
    auto K = tensor((device T *)keys + kv * BLOCK_HEAD, dextents<int, 2>(BLOCK_HEAD, visible), array<int, 2>{1, 1024});
    auto V = tensor((device T *)values + kv * BLOCK_HEAD, dextents<int, 2>(BLOCK_HEAD, visible), array<int, 2>{1, 1024});
    auto S = tensor(scores, dextents<int, 2>(C, ROWS), array<int, 2>{1, C});
    auto P = tensor(weights, dextents<int, 2>(C, ROWS), array<int, 2>{1, C});

    // S = Q K^T over one chunk; O = P V over the same chunk, accumulated.
    matmul2d<matmul2d_descriptor(ROWS, C, BLOCK_HEAD, false, true, false),
             execution_simdgroups<BLOCK_THREADS / 32>> qk;
    matmul2d<matmul2d_descriptor(ROWS, BLOCK_HEAD, C, false, false, false,
                                 matmul2d_descriptor::mode::multiply_accumulate),
             execution_simdgroups<BLOCK_THREADS / 32>> pv;
    auto O = pv.template get_destination_cooperative_tensor<decltype(P), decltype(V), float>();
    #pragma unroll
    for (uint16_t i = 0; i < O.get_capacity(); ++i) {
        if (O.is_valid_element(i)) O[i] = 0.0f;
    }

    const uint row = t / SPLIT, part = t % SPLIT;
    const uint own = first + p0 + min(row / 4, live - 1);  // last key this row sees
    // Scores in base 2: exp(x / 16) = exp2(x * log2(e) / 16).
    const float to_base2 = 0.0625f * M_LOG2E_F;
    if (t == 0) rescaled[0] = 0;
    for (uint key0 = 0, chunk = 0; key0 < visible; key0 += C, ++chunk) {
        auto Kc = K.slice(0, key0);
        qk.run(Q, Kc, S);
        threadgroup_barrier(mem_flags::mem_threadgroup);

        // Row softmax update over the chunk, SPLIT threads per row. A row
        // keeps its reference maximum until a score exceeds it by more than
        // LAZY (base 2): every weight stays at most 2^LAZY, well inside
        // FP16, and the values need rescaling only when a reference moves.
        constexpr float LAZY = 8.0f;
        float s[SPAN];
        float m = -INFINITY;
        #pragma unroll
        for (uint j = 0; j < SPAN; ++j) {
            const uint col = part * SPAN + j;
            const float x = key0 + col <= own ? scores[row * C + col] * to_base2 : -INFINITY;
            s[j] = x;
            m = max(m, x);
        }
        #pragma unroll
        for (uint k = 1; k < SPLIT; k <<= 1) m = max(m, simd_shuffle_xor(m, k));
        const float old = maximum[row];
        const float next = m > old + LAZY ? m : old;
        float l = 0.0f;
        #pragma unroll
        for (uint j = 0; j < SPAN; ++j) {
            const float e = exp2(s[j] - next);
            weights[row * C + part * SPAN + j] = half(e);
            l += e;
        }
        #pragma unroll
        for (uint k = 1; k < SPLIT; k <<= 1) l += simd_shuffle_xor(l, k);
        if (t == 0) rescaled[(chunk + 1) & 1] = 0;
        if (part == 0) {
            const float keep = exp2(old - next);
            maximum[row] = next;
            sum[row] = fma(sum[row], keep, l);
            scale[row] = keep;
            if (next != old) rescaled[chunk & 1] = 1;
        }
        threadgroup_barrier(mem_flags::mem_threadgroup);

        if (rescaled[chunk & 1]) {
            #pragma unroll
            for (uint16_t i = 0; i < O.get_capacity(); ++i) {
                if (O.is_valid_element(i)) O[i] *= scale[O.get_multidimensional_index(i)[1]];
            }
        }
        auto Vc = V.slice(0, key0);
        pv.run(P, Vc, O);
    }

    #pragma unroll
    for (uint16_t i = 0; i < O.get_capacity(); ++i) {
        if (!O.is_valid_element(i)) continue;
        const auto at = O.get_multidimensional_index(i);
        const uint col = at[0], r = at[1], position = r / 4, head = kv * 4 + r % 4;
        if (position >= live) continue;
        const float gate = query_gate[(p0 + position) * 8192 + head * 512 + BLOCK_HEAD + col];
        output[(p0 + position) * 4096 + head * BLOCK_HEAD + col] = (O[i] / sum[r]) / (1.0f + exp(-gate));
    }
}

#define LWIE_PREFILL_ATTENTION_BLOCK(NAME, T, R, C) \
kernel void NAME( \
    device const float *query_gate [[buffer(0)]], device const T *keys [[buffer(1)]], \
    device const T *values [[buffer(2)]], device float *output [[buffer(3)]], \
    constant uint2 &p [[buffer(4)]], uint group [[threadgroup_position_in_grid]], \
    uint t [[thread_index_in_threadgroup]]) { \
    threadgroup half qs[4 * R * BLOCK_HEAD]; \
    threadgroup float scores[4 * R * C]; \
    threadgroup half weights[4 * R * C]; \
    threadgroup float stats[3 * 4 * R]; \
    threadgroup uint rescaled[2]; \
    prefill_attention_block<T, R, C>(query_gate, keys, values, output, p, group, t, qs, scores, weights, stats, rescaled); \
}

#ifndef LWIE_PREFILL_ATTENTION_BLOCK_ROWS
#define LWIE_PREFILL_ATTENTION_BLOCK_ROWS 8
#endif
#ifndef LWIE_PREFILL_ATTENTION_BLOCK_KEYS
#define LWIE_PREFILL_ATTENTION_BLOCK_KEYS 64
#endif
LWIE_PREFILL_ATTENTION_BLOCK(lwie_prefill_attention_block, float,
    LWIE_PREFILL_ATTENTION_BLOCK_ROWS, LWIE_PREFILL_ATTENTION_BLOCK_KEYS)
LWIE_PREFILL_ATTENTION_BLOCK(lwie_prefill_attention_block_half, half,
    LWIE_PREFILL_ATTENTION_BLOCK_ROWS, LWIE_PREFILL_ATTENTION_BLOCK_KEYS)
