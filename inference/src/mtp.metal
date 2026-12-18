#include <metal_stdlib>
using namespace metal;

// MTP head helpers. The draft chain embeds tokens that exist only on the GPU
// (the trunk's selected token, the head's previous draft), so the row is
// chosen from a device buffer instead of a host-side binding offset. The
// arithmetic is that of lwie_embedding: 32 threadgroups of four SIMD32, one
// Q8_0 block per SIMD group. An ID outside the vocabulary (u32::MAX means no
// valid score) embeds row 0; the draft is only a proposal.
kernel void lwie_mtp_embed(
    device const uchar *table [[buffer(0)]],
    device const uint *token [[buffer(1)]],
    device float *hidden [[buffer(2)]],
    uint group [[threadgroup_position_in_grid]],
    uint simd_group [[simdgroup_index_in_threadgroup]],
    uint lane [[thread_index_in_simdgroup]]
) {
    const uint id = token[0];
    const ulong row = id < 248320u ? ulong(id) : 0ul;
    const uint block = group * 4 + simd_group;
    const ulong offset = row * 4352ul + ulong(block) * 34ul;
    float scale = 0.0f;
    if (lane == 0) {
        const ushort raw = ushort(ushort(table[offset]) | (ushort(table[offset + 1]) << 8));
        scale = float(as_type<half>(raw));
    }
    scale = simd_broadcast(scale, 0);
    hidden[block * 32 + lane] = float(as_type<char>(table[offset + 2 + lane])) * scale;
}

// Copy one 4,096-float row: 32 threadgroups of 128 threads.
kernel void lwie_mtp_copy(
    device const float *source [[buffer(0)]],
    device float *destination [[buffer(1)]],
    uint index [[thread_position_in_grid]]
) {
    destination[index] = source[index];
}
