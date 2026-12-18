// read_neon: sequential NEON read of a buffer, kept real by an XOR checksum.
//
//   uint64_t lwie_read_neon(const void *base, size_t bytes, size_t passes);
//
// Reads [base, base + bytes) `passes` times, front to back, 256 bytes (two
// 128-byte cache lines) per loop iteration, and returns the XOR of every
// 64-bit lane read. `bytes` must be a nonzero multiple of 256 and `base` must
// be 128-byte aligned; the host allocates every buffer with mmap, so each one
// starts on a 16 KiB page.
//
// What this follows, and where:
// - Register use, Procedure Call Standard for the Arm 64-bit Architecture
//   (AAPCS64), "General-purpose registers" and "SIMD and Floating-Point
//   registers": x0-x7 carry arguments, x9-x15 are scratch, v0-v7 and v16-v31
//   are caller-saved, and the low 64 bits of v8-v15 are callee-saved. This
//   leaf function therefore touches neither v8-v15 nor x18, which Apple
//   reserves ("Writing ARM64 code for Apple platforms": "The platforms
//   reserve register x18"). It is a leaf and builds no frame record, which the
//   same Apple page allows for leaf functions.
// - Cache line: 128 bytes, from sysctl hw.cachelinesize (which bench probe
//   prints). The architectural source, CTR_EL0.DminLine (Arm ARM, register
//   description "CTR_EL0, Cache Type Register": log2 of the number of 4-byte
//   words in the smallest data cache line), cannot be read here: macOS traps
//   MRS CTR_EL0 at EL0 (the read raised EXC_BAD_INSTRUCTION when tried
//   on this machine, which means SCTLR_EL1.UCT is 0). Each iteration consumes
//   exactly two lines, so no load pair crosses a line when the base is
//   128-byte aligned: 32-byte LDP Q pairs at offsets 0, 32, 64 and 96.
// - Data alignment: the Arm ARM section on alignment of data accesses
//   ("Alignment support", part B) makes unaligned SIMD loads to Normal memory
//   legal, so alignment here is for speed, not correctness. The extra cost of
//   a line-crossing access on this core is documented only in Apple's CPU
//   Optimization Guide, which is gated behind a developer agreement and was
//   not read; line alignment is chosen so that the question does not arise.
// - Code alignment: the Arm ARM sets no fetch alignment (instruction fetch
//   granularity is microarchitectural). The function entry and the loop head
//   are aligned to 128 bytes (.p2align 7), the line size sysctl reports (the
//   instruction-cache line, CTR_EL0.IminLine, cannot be read at EL0 either;
//   128 bytes is assumed to cover it), so the 19-instruction loop body (76
//   bytes) sits in one line. Apple's guide may recommend something else.
// - EOR3 is FEAT_SHA3 (Arm ARM, A64 instruction "EOR3"); present on this chip
//   (sysctl hw.optional.arm.FEAT_SHA3 = 1). One EOR3 folds two loaded vectors
//   into an accumulator, so 8 EOR3 cover 16 loads.

    .text
    .p2align 7
    .globl _lwie_read_neon
_lwie_read_neon:
    movi    v16.16b, #0
    movi    v17.16b, #0
    movi    v18.16b, #0
    movi    v19.16b, #0
    movi    v20.16b, #0
    movi    v21.16b, #0
    movi    v22.16b, #0
    movi    v23.16b, #0
    cbz     x2, 3f
1:  // one pass
    mov     x9, x0              // cursor
    mov     x10, x1             // bytes left
    .p2align 7
2:  ldp     q0, q1, [x9]
    ldp     q2, q3, [x9, #32]
    ldp     q4, q5, [x9, #64]
    ldp     q6, q7, [x9, #96]
    ldp     q24, q25, [x9, #128]
    ldp     q26, q27, [x9, #160]
    ldp     q28, q29, [x9, #192]
    ldp     q30, q31, [x9, #224]
    eor3    v16.16b, v16.16b, v0.16b, v24.16b
    eor3    v17.16b, v17.16b, v1.16b, v25.16b
    eor3    v18.16b, v18.16b, v2.16b, v26.16b
    eor3    v19.16b, v19.16b, v3.16b, v27.16b
    eor3    v20.16b, v20.16b, v4.16b, v28.16b
    eor3    v21.16b, v21.16b, v5.16b, v29.16b
    eor3    v22.16b, v22.16b, v6.16b, v30.16b
    eor3    v23.16b, v23.16b, v7.16b, v31.16b
    add     x9, x9, #256
    subs    x10, x10, #256
    b.ne    2b
    subs    x2, x2, #1
    b.ne    1b
3:  eor3    v16.16b, v16.16b, v17.16b, v18.16b
    eor3    v19.16b, v19.16b, v20.16b, v21.16b
    eor3    v22.16b, v22.16b, v23.16b, v16.16b
    eor     v19.16b, v19.16b, v22.16b
    mov     x0, v19.d[0]
    mov     x1, v19.d[1]
    eor     x0, x0, x1
    ret
