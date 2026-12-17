#import <Metal/Metal.h>
#include <stdint.h>

typedef struct {
    const void *buffer;
    size_t offset;
} LwieMetalBinding;

// These objects are borrowed from the Rust caller. This bridge neither submits
// the command buffer nor owns any pipeline, encoder or buffer.
int lwie_metal_dispatch(const void *raw_encoder, const void *raw_pipeline,
                        uint32_t groups, uint32_t threads,
                        const LwieMetalBinding *bindings, size_t count,
                        const uint8_t *bytes, size_t length) {
    id<MTLComputeCommandEncoder> encoder = (__bridge id<MTLComputeCommandEncoder>)raw_encoder;
    id<MTLComputePipelineState> pipeline = (__bridge id<MTLComputePipelineState>)raw_pipeline;
    if (!encoder || !pipeline || !groups || !threads ||
        pipeline.threadExecutionWidth != 32 || threads > pipeline.maxTotalThreadsPerThreadgroup) {
        return 1;
    }
    for (size_t i = 0; i < count; ++i) {
        id<MTLBuffer> buffer = (__bridge id<MTLBuffer>)bindings[i].buffer;
        if (!buffer || bindings[i].offset >= buffer.length) {
            return 2;
        }
    }

    [encoder setComputePipelineState:pipeline];
    for (size_t i = 0; i < count; ++i) {
        id<MTLBuffer> buffer = (__bridge id<MTLBuffer>)bindings[i].buffer;
        [encoder setBuffer:buffer offset:bindings[i].offset atIndex:i];
    }
    if (length)
        [encoder setBytes:bytes length:length atIndex:count];
    [encoder dispatchThreadgroups:MTLSizeMake(groups, 1, 1)
            threadsPerThreadgroup:MTLSizeMake(threads, 1, 1)];
    return 0;
}

void lwie_metal_buffer_barrier(const void *raw_encoder) {
    id<MTLComputeCommandEncoder> encoder = (__bridge id<MTLComputeCommandEncoder>)raw_encoder;
    [encoder memoryBarrierWithScope:MTLBarrierScopeBuffers];
}
