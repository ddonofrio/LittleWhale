// wait: a helper thread's spin-wait for a 64-bit sequence number.
//
//   uint64_t lwie_wait_wfe(const uint64_t *addr, uint64_t target);
//   uint64_t lwie_wait_poll(const uint64_t *addr, uint64_t target);
//
// Both return the first value read at `addr` that is >= target. The writer
// stores the new value with a release store (STLR, or a C11 release store).
//
// What this follows, and where:
// - lwie_wait_wfe arms the exclusive monitor with LDAXR and sleeps in WFE
//   until the event register is set. Arm Architecture Reference Manual for
//   A-profile (Arm ARM), "Wait for Event mechanism and Send event" and "Use of
//   Wait for Event (WFE) and Send Event (SEV) with locks": clearing the global
//   exclusive monitor, which another observer's store to the monitored
//   location does, generates an event that wakes a WFE. The manual also lets
//   WFE return for other reasons (spurious events, the event stream), so the
//   value is re-read in a loop. CLREX leaves the monitor in the open state
//   on exit.
// - lwie_wait_poll is a plain acquire-load loop (LDAR), the reference for
//   what WFE adds or costs.
// - The waited-on word is on its own 128-byte cache line (the host aligns it:
//   sysctl hw.cachelinesize gives 128 bytes), so the monitor's granule is not
//   disturbed by unrelated stores. The Arm ARM makes the exclusive
//   reservation granule IMPLEMENTATION DEFINED (CTR_EL0.ERG, at most 2 KiB);
//   CTR_EL0 traps at EL0 on macOS, so ERG is not known here, and the waited-on
//   word and the acknowledgement are 128 bytes apart, which is enough only if
//   ERG <= 128 bytes (not verified).
// - Code alignment: entries at 64 bytes; no loop here is hot enough for its
//   alignment to matter against a wake-up measured in tens of nanoseconds.

    .text
    .p2align 6
    .globl _lwie_wait_wfe
_lwie_wait_wfe:
    ldaxr   x2, [x0]
    cmp     x2, x1
    b.hs    2f
1:  wfe
    ldaxr   x2, [x0]
    cmp     x2, x1
    b.lo    1b
2:  clrex
    mov     x0, x2
    ret

    .p2align 6
    .globl _lwie_wait_poll
_lwie_wait_poll:
1:  ldar    x2, [x0]
    cmp     x2, x1
    b.lo    1b
    mov     x0, x2
    ret
