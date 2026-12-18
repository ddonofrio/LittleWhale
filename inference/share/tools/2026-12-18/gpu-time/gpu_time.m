// GPU time of a Metal command buffer, for profiling a block of work at its own scale.
// Call it after the buffer has been committed and has completed (for example after waitUntilCompleted).
// It returns the seconds between the moment the GPU started the buffer's work and the moment it ended,
// which leaves out the time the buffer waited to be scheduled and the host's wait.
#import <Metal/Metal.h>

double gpu_seconds_of_command(const void *raw_command) {
    id<MTLCommandBuffer> command = (__bridge id<MTLCommandBuffer>)raw_command;
    return command.GPUEndTime - command.GPUStartTime;
}
