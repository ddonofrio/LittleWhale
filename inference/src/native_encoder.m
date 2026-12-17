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

#include <string.h>

static void copy_error(uint8_t *out, size_t capacity, NSString *message) {
    if (!capacity) return;
    const char *description = message.UTF8String;
    if (!description) description = "Metal pipeline initialization failed";
    size_t length = strnlen(description, capacity - 1);
    memcpy(out, description, length);
    out[length] = 0;
}

// Returns an owned library or pipeline. Rust releases each via lwie_metal_release.
const void *lwie_metal_library(const void *raw_device, const uint8_t *source,
                               size_t length, uint8_t *error, size_t capacity) {
    @autoreleasepool {
        id<MTLDevice> device = (__bridge id<MTLDevice>)raw_device;
        NSString *text = [[NSString alloc] initWithBytes:source
                                                  length:length
                                                encoding:NSUTF8StringEncoding];
        if (!device || !text) {
            copy_error(error, capacity, @"Missing Metal device or invalid shader source");
            return NULL;
        }
        NSError *failure = nil;
        id<MTLLibrary> library = [device newLibraryWithSource:text options:nil error:&failure];
        if (!library) copy_error(error, capacity, failure.localizedDescription);
        return (__bridge_retained const void *)library;
    }
}

const void *lwie_metal_pipeline(const void *raw_device, const void *raw_library,
                                const uint8_t *name, size_t length, uint32_t threads,
                                uint8_t *error, size_t capacity) {
    @autoreleasepool {
        id<MTLDevice> device = (__bridge id<MTLDevice>)raw_device;
        id<MTLLibrary> library = (__bridge id<MTLLibrary>)raw_library;
        NSString *entry = [[NSString alloc] initWithBytes:name
                                                    length:length
                                                  encoding:NSUTF8StringEncoding];
        id<MTLFunction> function = entry ? [library newFunctionWithName:entry] : nil;
        if (!device || !function) {
            copy_error(error, capacity, @"Missing Metal device or shader entry point");
            return NULL;
        }
        NSError *failure = nil;
        id<MTLComputePipelineState> pipeline =
            [device newComputePipelineStateWithFunction:function error:&failure];
        if (!pipeline) {
            copy_error(error, capacity, failure.localizedDescription);
            return NULL;
        }
        if (pipeline.threadExecutionWidth != 32 || pipeline.maxTotalThreadsPerThreadgroup < threads) {
            copy_error(error, capacity, @"Metal pipeline does not support the required launch width");
            return NULL;
        }
        return (__bridge_retained const void *)pipeline;
    }
}

void lwie_metal_release(const void *object) {
    (void)(__bridge_transfer id)object;
}
