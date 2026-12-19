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
