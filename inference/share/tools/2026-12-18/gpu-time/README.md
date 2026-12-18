# GPU time of a command buffer

**What it measures.** The time the GPU itself spent on one Metal command buffer, in seconds, from `GPUStartTime` and `GPUEndTime`. Wall-clock time around a submit also counts scheduling and the host's wait; this does not, so it is the instrument for a kernel or a stage measured alone.

**File.** `gpu_time.m`, one Objective-C function.

**How to use it.** Add the function to the Objective-C bridge the engine already has, declare it on the Rust side, and call it with the command buffer's pointer after the submit has completed:

```rust
unsafe extern "C" { fn gpu_seconds_of_command(command: *const core::ffi::c_void) -> f64; }
```

Encode only the work you want to time into that command buffer, repeat it (two untimed runs, then seven or more), and report the median with the minimum and maximum. On the M5 Pro the spread of such a measurement was a few microseconds on kernels of tens to hundreds of microseconds.

A figure for a piece measured alone is not a figure for the engine: measure the engine too.
