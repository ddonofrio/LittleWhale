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

// Resource creation and command submission are only called by an explicit
// model load/step. Creating or compiling the bridge does not open a device.
const void *lwie_metal_device(void) {
    return (__bridge_retained const void *)MTLCreateSystemDefaultDevice();
}

size_t lwie_metal_max_buffer(const void *raw_device) {
    return ((__bridge id<MTLDevice>)raw_device).maxBufferLength;
}

uint64_t lwie_metal_allocated(const void *raw_device) {
    return ((__bridge id<MTLDevice>)raw_device).currentAllocatedSize;
}

uint64_t lwie_metal_working_set(const void *raw_device) {
    return ((__bridge id<MTLDevice>)raw_device).recommendedMaxWorkingSetSize;
}

const void *lwie_metal_queue(const void *raw_device) {
    return (__bridge_retained const void *)[(__bridge id<MTLDevice>)raw_device newCommandQueue];
}

const void *lwie_metal_shared_buffer(const void *raw_device, size_t length) {
    id<MTLDevice> device = (__bridge id<MTLDevice>)raw_device;
    return (__bridge_retained const void *)[device newBufferWithLength:length
                                                             options:MTLResourceStorageModeShared];
}

uint8_t *lwie_metal_buffer_range(const void *raw_buffer, size_t offset, size_t length) {
    // Keep ARC's interior-pointer retain local to this call. The caller
    // owns raw_buffer for the lifetime of the returned bytes.
    id<MTLBuffer> __attribute__((objc_precise_lifetime)) buffer = (__bridge id<MTLBuffer>)raw_buffer;
    if (!buffer || offset > buffer.length || length > buffer.length - offset) return NULL;
    uint8_t *contents = buffer.contents;
    return contents ? contents + offset : NULL;
}

int lwie_metal_begin(const void *raw_queue, const void **command, const void **encoder) {
    @autoreleasepool {
        id<MTLCommandQueue> queue = (__bridge id<MTLCommandQueue>)raw_queue;
        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> ce = [cb computeCommandEncoderWithDispatchType:MTLDispatchTypeSerial];
        if (!cb || !ce) return 1;
        *command = (__bridge_retained const void *)cb;
        *encoder = (__bridge_retained const void *)ce;
        return 0;
    }
}

void lwie_metal_end(const void *raw_encoder) {
    [(__bridge id<MTLComputeCommandEncoder>)raw_encoder endEncoding];
}

int lwie_metal_submit(const void *raw_command, uint8_t *error, size_t capacity) {
    @autoreleasepool {
        id<MTLCommandBuffer> cb = (__bridge id<MTLCommandBuffer>)raw_command;
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.status == MTLCommandBufferStatusCompleted) return 0;
        copy_error(error, capacity, cb.error.localizedDescription ?: @"Metal command did not complete");
        return 1;
    }
}

// Seconds between the command's GPU start and end, after a completed submit.
double lwie_metal_gpu_seconds(const void *raw_command) {
    id<MTLCommandBuffer> cb = (__bridge id<MTLCommandBuffer>)raw_command;
    return cb.GPUEndTime - cb.GPUStartTime;
}

// The command's GPU start and end on the host clock of lwie_metal_host_seconds.
void lwie_metal_gpu_interval(const void *raw_command, double *start, double *end) {
    id<MTLCommandBuffer> cb = (__bridge id<MTLCommandBuffer>)raw_command;
    *start = cb.GPUStartTime;
    *end = cb.GPUEndTime;
}

// Seconds on the host clock Metal stamps GPUStartTime and GPUEndTime with.
#include <mach/mach_time.h>
double lwie_metal_host_seconds(void) {
    static mach_timebase_info_data_t base;
    if (base.denom == 0) mach_timebase_info(&base);
    return (double)mach_absolute_time() * base.numer / base.denom / 1e9;
}

// Return contiguous ICU match ends in UTF-16 code units.
size_t lwie_qwen_piece_ends(const uint8_t *bytes, size_t length, size_t *ends, size_t capacity) {
    @autoreleasepool {
        NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        NSRegularExpression *regex = [NSRegularExpression
            regularExpressionWithPattern:@"(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\\r\\n\\p{L}\\p{N}]?[\\p{L}\\p{M}]+|\\p{N}| ?[^\\s\\p{L}\\p{M}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+"
            options:0 error:NULL];
        if (!text || !regex) return SIZE_MAX;
        NSArray<NSTextCheckingResult *> *matches = [regex matchesInString:text options:0
                                                                    range:NSMakeRange(0, text.length)];
        if (matches.count > capacity) return SIZE_MAX;
        size_t used = 0, end = 0;
        for (NSTextCheckingResult *match in matches) {
            NSRange range = match.range;
            if (range.location != end || !range.length) return SIZE_MAX;
            end = NSMaxRange(range);
            ends[used++] = end;
        }
        return end == text.length ? used : SIZE_MAX;
    }
}


bool lwie_metal_is_m5_pro(const void *raw_device) {
    id<MTLDevice> device = (__bridge id<MTLDevice>)raw_device;
    return [device.name isEqualToString:@"Apple M5 Pro"];
}

#ifdef LWIE_PREFILL_HYBRID
#include <arm_neon.h>
#include <Accelerate/Accelerate.h>
#include <dispatch/dispatch.h>
void lwie_hybrid_commit(const void *cb) {
    [(__bridge id<MTLCommandBuffer>)cb commit];
}
int lwie_hybrid_wait(const void *cb) {
    id<MTLCommandBuffer> command=(__bridge id<MTLCommandBuffer>)cb;
    [command waitUntilCompleted];
    return command.status != MTLCommandBufferStatusCompleted;
}
void lwie_hybrid_product(const uint8_t *weights, const float *input, float *output,
                         float *dense, uint32_t m, uint32_t k, uint32_t n,
                         uint32_t xstride, uint32_t ystride, uint32_t start,
                         uint32_t layout, uint32_t partitions) {
    const uint32_t blocks=k/32;
    float *tile=dense;
    for(uint32_t row=start;row<m;row++) {
        for(uint32_t b=0;b<blocks;b++) {
            size_t index=layout==2 ? (row/4*blocks+b)*4+row%4 : row*blocks+b;
            const uint8_t *values=layout==0 ? weights+index*34+2 : weights+index*32;
            const uint8_t *scale=layout==0 ? weights+index*34 : weights+(size_t)m*k+index*2;
            _Float16 dh;
            memcpy(&dh,scale,2);
            float d=(float)dh;
            for(int j=0;j<2;j++) {
                int8x16_t q=vld1q_s8((const int8_t *)(values+16*j));
                int16x8_t a=vmovl_s8(vget_low_s8(q)),b=vmovl_high_s8(q);
                vst1q_f32(tile+0,vmulq_n_f32(vcvtq_f32_s32(vmovl_s16(vget_low_s16(a))),d));
                vst1q_f32(tile+4,vmulq_n_f32(vcvtq_f32_s32(vmovl_high_s16(a)),d));
                vst1q_f32(tile+8,vmulq_n_f32(vcvtq_f32_s32(vmovl_s16(vget_low_s16(b))),d));
                vst1q_f32(tile+12,vmulq_n_f32(vcvtq_f32_s32(vmovl_high_s16(b)),d));
                tile+=16;
            }
        }
    }
    if (partitions == 1) {
        cblas_sgemm(CblasRowMajor,CblasNoTrans,CblasTrans,n,m-start,k,1,input,xstride,
                    dense,k,0,output+start,ystride);
        return;
    }
    const uint32_t rows=m-start;
    // Each job owns aligned output columns across all prompt positions.
    // The blocking join keeps both the input and dense scratch alive.
    dispatch_apply(partitions,dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^(size_t part) {
        const uint32_t lo=(uint32_t)(rows*part/partitions)/16*16;
        const uint32_t hi=part+1==partitions ? rows:(uint32_t)(rows*(part+1)/partitions)/16*16;
        if (hi>lo) cblas_sgemm(CblasRowMajor,CblasNoTrans,CblasTrans,n,hi-lo,k,1,input,xstride,
                               dense+(size_t)lo*k,k,0,output+start+lo,ystride);
    });
}
#endif
