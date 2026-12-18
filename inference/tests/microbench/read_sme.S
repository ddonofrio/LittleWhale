// read_sme: sequential read of a buffer in SME streaming mode with SME2
// four-vector loads, kept real by an EOR3 checksum.
//
//   uint64_t lwie_read_sme(const void *base, size_t bytes, size_t passes);
//
// Reads [base, base + bytes) `passes` times, front to back, 8 streaming
// vectors per loop iteration (8 x SVL bytes: 512 bytes at the 512-bit SVL of
// this chip, four 128-byte cache lines), and returns the XOR of every 64-bit
// lane read. `bytes` must be a nonzero multiple of 8 x SVL and `base` must be
// aligned to 8 x SVL (the host's buffers start on a 16 KiB page).
// lwie_svl_bytes returns SVL in bytes (RDSVL), so the host can check both.
//
// What this follows, and where:
// - Streaming mode: Arm Architecture Reference Manual for A-profile (Arm ARM),
//   chapter "The Scalable Matrix Extension" and the instruction pages SMSTART
//   and SMSTOP. Entering or leaving streaming mode sets every Z and P register
//   to zero (Arm ARM, "Process state PSTATE.SM": "the Z, P and FFR registers
//   are set to zero"). The low 64 bits of v8-v15 are callee-saved under the
//   Procedure Call Standard for the Arm 64-bit Architecture (AAPCS64), "SIMD
//   and Floating-Point registers", and are aliased by z8-z15, so d8-d15 are
//   saved before SMSTART and restored after SMSTOP. ZA is not used and
//   SMSTART SM leaves PSTATE.ZA alone, so the ZA lazy-save scheme (AAPCS64,
//   "The ZA lazy saving scheme") does not apply; the function is an ordinary
//   non-streaming function to its caller.
// - FEAT_SME_FA64 is absent (no sysctl hw.optional.arm.FEAT_SME_FA64 key on
//   this machine), so no Advanced SIMD instruction runs in streaming mode
//   (Arm ARM, "Streaming SVE mode", the list of instructions that are illegal
//   when PSTATE.SM is 1 without FEAT_SME_FA64). The checksum therefore leaves
//   streaming mode through memory: STR (vector) to the stack, SMSTOP, LDP.
// - The loads: SME2 LD1B (scalar plus immediate, consecutive registers,
//   four registers) with a predicate-as-counter from PTRUE (predicate as
//   counter), Arm ARM instruction pages "LD1B (scalar plus immediate,
//   consecutive registers)" and "PTRUE (predicate as counter)". The second
//   load's immediate is #4, MUL VL (the immediate is a multiple of 4 in
//   -32..28). EOR3 is the SVE2 bitwise exclusive OR of three vectors, legal in
//   streaming SVE mode.
// - Cache line 128 bytes (sysctl hw.cachelinesize; CTR_EL0 traps at EL0 on
//   macOS, see read_neon.S). With an 8 x SVL aligned base no vector load
//   crosses a line. No Arm or Apple document read here states the cost of a
//   line-crossing streaming load on this core; alignment avoids the question.
// - Code: entry and loop head aligned to 128 bytes (.p2align 7), one
//   instruction-cache line as far as sysctl tells (hw.cachelinesize). The Arm ARM sets no fetch
//   alignment; Apple's CPU optimization guide was not available to read.

    .arch armv9-a+sme2
    .text

    .p2align 7
    .globl _lwie_read_sme
_lwie_read_sme:
    sub     sp, sp, #128
    stp     d8, d9, [sp, #0]
    stp     d10, d11, [sp, #16]
    stp     d12, d13, [sp, #32]
    stp     d14, d15, [sp, #48]
    smstart sm
    ptrue   pn8.b
    rdsvl   x11, #8             // bytes per iteration: 8 vectors
    mov     z16.d, #0
    mov     z17.d, #0
    mov     z18.d, #0
    mov     z19.d, #0
    cbz     x2, 3f
1:  mov     x9, x0
    mov     x10, x1
    .p2align 7
2:  ld1b    {z0.b-z3.b}, pn8/z, [x9]
    ld1b    {z4.b-z7.b}, pn8/z, [x9, #4, mul vl]
    eor3    z16.d, z16.d, z0.d, z4.d
    eor3    z17.d, z17.d, z1.d, z5.d
    eor3    z18.d, z18.d, z2.d, z6.d
    eor3    z19.d, z19.d, z3.d, z7.d
    add     x9, x9, x11
    subs    x10, x10, x11
    b.ne    2b
    subs    x2, x2, #1
    b.ne    1b
3:  eor3    z16.d, z16.d, z17.d, z18.d
    eor     z16.d, z16.d, z19.d
    add     x12, sp, #64
    str     z16, [x12]          // first 64 bytes of the vector: one SVL
    smstop  sm
    ldp     x0, x1, [sp, #64]
    ldp     x2, x3, [sp, #80]
    eor     x0, x0, x1
    eor     x2, x2, x3
    eor     x0, x0, x2
    ldp     x2, x3, [sp, #96]
    ldp     x4, x5, [sp, #112]
    eor     x2, x2, x3
    eor     x4, x4, x5
    eor     x0, x0, x2
    eor     x0, x0, x4
    ldp     d8, d9, [sp, #0]
    ldp     d10, d11, [sp, #16]
    ldp     d12, d13, [sp, #32]
    ldp     d14, d15, [sp, #48]
    add     sp, sp, #128
    ret

// lwie_svl_bytes: the streaming vector length in bytes. RDSVL is legal
// outside streaming mode (Arm ARM, instruction page "RDSVL").
    .p2align 4
    .globl _lwie_svl_bytes
_lwie_svl_bytes:
    rdsvl   x0, #1
    ret
