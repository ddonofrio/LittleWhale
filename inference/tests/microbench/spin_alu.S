// spin_alu: keeps a core busy with NEON arithmetic on registers only, no
// memory access: the control that separates a CPU thread's power and heat
// from its use of the memory bus.
//
//   void lwie_spin_alu(size_t iterations);
//
// Each iteration issues 16 independent FMLA (vector, single precision) on
// v16-v31, one per register, so the chains do not stall each other.
//
// What this follows, and where:
// - Registers: AAPCS64, "SIMD and Floating-Point registers": v16-v31 are
//   caller-saved, so this leaf function saves nothing; v8-v15 are untouched.
// - FMLA (vector): Arm ARM, A64 instruction page "FMLA (vector)".
// - Code alignment: entry and loop head at 128 bytes (.p2align 7), the line
//   size sysctl hw.cachelinesize reports; the loop body (19 instructions)
//   fits in one line. No manual read here states a fetch alignment for this
//   core.

    .text
    .p2align 7
    .globl _lwie_spin_alu
_lwie_spin_alu:
    fmov    v0.4s, #1.0
    fmov    v1.4s, #0.5
    mov     v16.16b, v0.16b
    mov     v17.16b, v0.16b
    mov     v18.16b, v0.16b
    mov     v19.16b, v0.16b
    mov     v20.16b, v0.16b
    mov     v21.16b, v0.16b
    mov     v22.16b, v0.16b
    mov     v23.16b, v0.16b
    mov     v24.16b, v0.16b
    mov     v25.16b, v0.16b
    mov     v26.16b, v0.16b
    mov     v27.16b, v0.16b
    mov     v28.16b, v0.16b
    mov     v29.16b, v0.16b
    mov     v30.16b, v0.16b
    mov     v31.16b, v0.16b
    cbz     x0, 2f
    .p2align 7
1:  fmla    v16.4s, v0.4s, v1.4s
    fmla    v17.4s, v0.4s, v1.4s
    fmla    v18.4s, v0.4s, v1.4s
    fmla    v19.4s, v0.4s, v1.4s
    fmla    v20.4s, v0.4s, v1.4s
    fmla    v21.4s, v0.4s, v1.4s
    fmla    v22.4s, v0.4s, v1.4s
    fmla    v23.4s, v0.4s, v1.4s
    fmla    v24.4s, v0.4s, v1.4s
    fmla    v25.4s, v0.4s, v1.4s
    fmla    v26.4s, v0.4s, v1.4s
    fmla    v27.4s, v0.4s, v1.4s
    fmla    v28.4s, v0.4s, v1.4s
    fmla    v29.4s, v0.4s, v1.4s
    fmla    v30.4s, v0.4s, v1.4s
    fmla    v31.4s, v0.4s, v1.4s
    subs    x0, x0, #1
    b.ne    1b
2:  ret
