#include <metal_stdlib>
#include <metal_tensor>
#include <MetalPerformancePrimitives/MetalPerformancePrimitives.h>
using namespace metal;
using namespace mpp::tensor_ops;

// Probe kernels for the GPU's matrix operations (Metal 4 TensorOps) at the
// shapes of a generation step: a weight matrix W of `rows` x `k` (8-bit values
// or half, row-major) against `cols` activation columns X of `k` values each.
// Y holds `cols` columns of `rows` floats (or int32 for imm_raw with int8).
//
// imm_raw:     one matmul over the whole K per output tile (no block scales).
// imm_blocked: K in slices of KB columns, as Q8_0's blocks of 32 require: one
//              matmul per slice into a cooperative tensor P, then a float
//              stage acc += P * ws[b][row] (* xf[b][col] when COLF), so the
//              per-block weight scale (and the activation group factor) are
//              applied once per block, row and column.
// Each threadgroup of G SIMD groups owns TM rows and TN columns; threadgroup
// t takes column tile t % (cols / TN) of row tile t / (cols / TN), so the
// column tiles of one row tile run next to each other and share its weights.
// The host chooses shapes that cover rows and cols exactly.
struct ImmParams { uint rows; uint k; uint cols; uint pad; };

// Explicit instantiations repeat the parameter lists, hence the macros.
#define IMM_RAW_ARGS(TX, TW, TY) device TW *w [[buffer(0)]], device TX *x [[buffer(1)]], \
    device TY *y [[buffer(2)]], constant ImmParams &p [[buffer(3)]], uint tg [[threadgroup_position_in_grid]]
#define IMM_BLK_ARGS(TX, TW) device TW *w [[buffer(0)]], device TX *x [[buffer(1)]], \
    device float *y [[buffer(2)]], constant ImmParams &p [[buffer(3)]], device const half *ws [[buffer(4)]], \
    device const float *xf [[buffer(5)]], uint tg [[threadgroup_position_in_grid]]

template<typename TX, typename TW, typename TY, int TM, int TN, int G>
kernel void imm_raw(IMM_RAW_ARGS(TX, TW, TY)) {
    const int k = p.k, rows = p.rows, cols = p.cols, tiles = cols / TN;
    const int row0 = int(tg) / tiles * TM, col0 = int(tg) % tiles * TN;
    auto X = tensor(x, dextents<int, 2>(k, cols), array<int, 2>{1, k});
    auto W = tensor(w, dextents<int, 2>(k, rows), array<int, 2>{1, k});
    auto Y = tensor(y, dextents<int, 2>(rows, cols), array<int, 2>{1, rows});
    auto A = X.slice(0, col0);
    auto B = W.slice(0, row0);
    auto C = Y.slice(row0, col0);
    matmul2d<matmul2d_descriptor(TN, TM, static_cast<int>(dynamic_extent), false, true, false),
             execution_simdgroups<G>> op;
    auto acc = op.template get_destination_cooperative_tensor<decltype(A), decltype(B), TY>();
    op.run(A, B, acc);
    acc.store(C);
}

template<typename TX, typename TW, typename TI, int TM, int TN, int G, int KB, int COLF>
kernel void imm_blocked(IMM_BLK_ARGS(TX, TW)) {
    const int k = p.k, rows = p.rows, cols = p.cols, tiles = cols / TN, blocks = k / KB;
    const int row0 = int(tg) / tiles * TM, col0 = int(tg) % tiles * TN;
    auto X = tensor(x, dextents<int, 2>(k, cols), array<int, 2>{1, k});
    auto W = tensor(w, dextents<int, 2>(k, rows), array<int, 2>{1, k});
    auto Y = tensor(y, dextents<int, 2>(rows, cols), array<int, 2>{1, rows});
    matmul2d<matmul2d_descriptor(TN, TM, KB, false, true, false), execution_simdgroups<G>> op;
    auto A0 = X.slice(0, col0);
    auto B0 = W.slice(0, row0);
    auto P = op.template get_destination_cooperative_tensor<decltype(A0), decltype(B0), TI>();
    auto acc = op.template get_destination_cooperative_tensor<decltype(A0), decltype(B0), float>();
    const int cap = P.get_capacity();
    for (int i = 0; i < cap; ++i) acc[i] = 0.0f;
    for (int b = 0; b < blocks; ++b) {
        auto A = X.slice(b * KB, col0);
        auto B = W.slice(b * KB, row0);
        op.run(A, B, P);
        device const half *wsb = ws + b * rows + row0;
        device const float *xfb = xf + b * cols + col0;
        #pragma unroll
        for (int i = 0; i < cap; ++i) {
            if (!P.is_valid_element(i)) continue;
            const auto id = P.get_multidimensional_index(i);
            float f = float(wsb[id[0]]);
            if (COLF) f *= xfb[id[1]];
            acc[i] = fma(float(P[i]), f, acc[i]);
        }
    }
    auto C = Y.slice(row0, col0);
    acc.store(C);
}

// Hand-loaded FP32 form ("candidate A"): each SIMD group owns 8*RT rows. Per
// block of 32, its lanes load the rows' 32 Q8_0 bytes and the block's FP16
// scale themselves, form the exact FP32 weights w = s * q (at most 19
// significant bits) into the SIMD group's own threadgroup tile, and the group
// multiplies them with simdgroup_float8x8 against 8-column activation tiles
// read straight from device memory. K step j of each block (j = 0..3) goes to
// accumulator set j % NA; the NA sets are summed pairwise at the end. NT is the
// number of 8-column tiles (1: 8 columns, 2: 16). Weights: values row-major
// (rows x k), then scales [k/32][rows] half. Y holds the columns' rows.
template<int RT, int NT, int SG, int NA>
kernel void imm_hand(device const uchar *w [[buffer(0)]], device const float *x [[buffer(1)]], device float *y [[buffer(2)]],
                     constant ImmParams &p [[buffer(3)]], uint tg [[threadgroup_position_in_grid]],
                     uint sg [[simdgroup_index_in_threadgroup]], uint lane [[thread_index_in_simdgroup]]) {
    constexpr int ROWS = 8 * RT, LPR = 32 / ROWS, BPL = 32 / LPR;   // lanes per row, bytes per lane
    threadgroup float tile[SG][32 * ROWS];
    threadgroup float *W = tile[sg];
    const int k = p.k, rows = p.rows, blocks = k / 32;
    const int row0 = (int(tg) * SG + int(sg)) * ROWS;
    const int myrow = int(lane) / LPR, part = int(lane) % LPR;
    device const half *scales = (device const half *)(w + ulong(rows) * k);
    simdgroup_float8x8 acc[NA][NT][RT];
    for (int j = 0; j < NA; ++j)
        for (int c = 0; c < NT; ++c)
            for (int r = 0; r < RT; ++r) acc[j][c][r] = make_filled_simdgroup_matrix<float, 8, 8>(0.0f);
    for (int b = 0; b < blocks; ++b) {
        const float s = float(scales[b * rows + row0 + myrow]);
        device const uchar *q = w + ulong(row0 + myrow) * k + b * 32 + part * BPL;
        #pragma unroll
        for (int c4 = 0; c4 < BPL / 16; ++c4) {
            const uint4 bits = ((device const uint4 *)q)[c4];
            #pragma unroll
            for (int e = 0; e < 4; ++e) {
                const float4 v = float4(as_type<char4>(bits[e])) * s;
                const int kk = part * BPL + c4 * 16 + e * 4;
                W[(kk + 0) * ROWS + myrow] = v.x;
                W[(kk + 1) * ROWS + myrow] = v.y;
                W[(kk + 2) * ROWS + myrow] = v.z;
                W[(kk + 3) * ROWS + myrow] = v.w;
            }
        }
        simdgroup_barrier(mem_flags::mem_threadgroup);
        #pragma unroll
        for (int j = 0; j < 4; ++j) {
            simdgroup_float8x8 a[NT], m[RT];
            #pragma unroll
            for (int c = 0; c < NT; ++c) simdgroup_load(a[c], x + ulong(c * 8) * k + b * 32 + j * 8, ulong(k));
            #pragma unroll
            for (int r = 0; r < RT; ++r) simdgroup_load(m[r], W + j * 8 * ROWS + r * 8, ROWS);
            #pragma unroll
            for (int c = 0; c < NT; ++c)
                #pragma unroll
                for (int r = 0; r < RT; ++r) simdgroup_multiply_accumulate(acc[j % NA][c][r], a[c], m[r], acc[j % NA][c][r]);
        }
        simdgroup_barrier(mem_flags::mem_threadgroup);
    }
    #pragma unroll
    for (int c = 0; c < NT; ++c)
        #pragma unroll
        for (int r = 0; r < RT; ++r) {
            // Same element layout for every matrix of one type: add lane by lane, pairwise.
            for (int h = NA / 2; h > 0; h /= 2)
                for (int j = 0; j < h; ++j) {
                    auto ea = acc[j][c][r].thread_elements(), eb = acc[j + h][c][r].thread_elements();
                    acc[j][c][r].thread_elements()[0] = ea[0] + eb[0];
                    acc[j][c][r].thread_elements()[1] = ea[1] + eb[1];
                }
            simdgroup_store(acc[0][c][r], y + ulong(c * 8) * rows + row0 + r * 8, ulong(rows));
        }
}
#define IMM_HAND(RT, NT, SG, NA) template [[host_name("hand_r" #RT "_n" #NT "_g" #SG "_a" #NA)]] kernel void imm_hand<RT, NT, SG, NA>( \
    device const uchar *w [[buffer(0)]], device const float *x [[buffer(1)]], device float *y [[buffer(2)]], \
    constant ImmParams &p [[buffer(3)]], uint tg [[threadgroup_position_in_grid]], \
    uint sg [[simdgroup_index_in_threadgroup]], uint lane [[thread_index_in_simdgroup]]);
IMM_HAND(2, 1, 4, 4) IMM_HAND(2, 1, 4, 1) IMM_HAND(4, 1, 4, 1) IMM_HAND(4, 1, 4, 2) IMM_HAND(2, 2, 4, 1) IMM_HAND(2, 2, 4, 2) IMM_HAND(4, 2, 4, 1) IMM_HAND(2, 1, 4, 2)
