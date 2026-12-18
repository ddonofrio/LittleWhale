# Measure how the idle CPU cores share the memory bus with the GPU

Added microbenchmarks in [`inference/tests/microbench/`](../../inference/tests/microbench/run.sh) that measure, on the Mac mini M5 Pro, whether CPU cores can use memory bandwidth while the GPU streams weights, whether an L2-resident CPU working set survives that stream, and how fast a helper thread answers. The GPU side is the engine's own `lwie_spec_down` kernel from [`spec_q8.metal`](../../inference/src/spec_q8.metal), compiled at run time over a synthetic 4 GiB weight buffer, at width 1 (bound by the read) and width 8 (bound by arithmetic). The CPU side is hand-written ARM64 assembly: a NEON streaming read, an SME2 streaming-mode read, register-only NEON arithmetic as a control, and LDAXR+WFE and LDAR spin-waits. Each file names the Arm and Apple manual sections behind its register use and alignment. `run.sh` builds with the Command Line Tools' `clang` and runs each test under the machine lock. No model is loaded.

GPU alone, 9 command buffers each: width 1 read 297.2 GB/s and width 8 read 170.8 GB/s. A/A noise of the GPU alone was 0.03 to 0.11% median |diff| at width 1 and 0.16 to 0.22% at width 8. Every level ran 7 alternated pairs against the GPU alone.

CPU threads reading disjoint DRAM slices beside the GPU (QoS user-interactive):

| CPU threads | width 1: GPU diff %, CPU GB/s, sum | width 8: GPU diff %, CPU GB/s, sum |
| ---: | --- | --- |
| 1 | −10.8, 34.3, 299.4 | −1.2, 62.9, 234.4 |
| 2 | −19.7, 61.8, 300.7 | −4.9, 105.8, 271.3 |
| 5 | −36.4, 111.0, 300.1 | −13.3, 156.3, 297.1 |
| 15 | −46.5, 139.1, 295.4 | −15.4, 158.8, 297.0 |

L2-resident CPU loops beside the width-1 stream:

| loop, working set | CPU GB/s, GPU idle → streaming | GPU diff % |
| --- | --- | ---: |
| SME, 6 MiB, Super cluster | 518 → 518 | +0.07 |
| NEON, 6 MiB, Super cluster | 115 → 115 | −0.15 |
| SME, 12 MiB, Super cluster | 381 → 252 | −1.14 |
| NEON, 12 + 6 + 6 MiB, all packed on Super | 78–80 → 34–87 | −9.6 |

Helper wake latency, one way, p50 (p99): spinning 0.04 to 0.08 µs (≤ 0.25 µs) on the same cluster; blocking (`os_sync_wait_on_address`, condition variable, dispatch semaphore) 4.4 to 5.3 µs after short gaps and 6 to 11 µs after 5 ms (≤ 17 µs). The GPU stream did not slow either. A time-constraint policy moved spinning helpers to other clusters and exposed them to 0.6 to 0.8 ms preemptions.

What it means for the idle cores: during a plain, bus-bound step the CPU has no spare bus, and every CPU GB/s costs the GPU 0.94 to 0.98 GB/s, so CPU cores must not read weights from DRAM then. During an arithmetic-bound width-8 pass, one or two cores can read 60 to 100 GB/s for a GPU cost of 1 to 5%. Cores that compute without memory traffic cost the GPU nothing, so the losses come from bus contention, not from power. A working set held in a cluster's L2, about half its size, survives the GPU stream at no cost, and SME reads it at about 500 GB/s per cluster. Placement cannot be pinned: the scheduler packed compute threads onto the Super cluster and spread memory readers and SME threads over all clusters. A design must keep its set within one cluster's share or check `pthread_cpu_number_np`.

Two errors were found and corrected along the way. Threads reading one shared buffer from staggered offsets hit each other's lines in L2 and reported 460 GB/s, above the bus, so each thread now reads its own slice. The earlier draft's claim that CTR_EL0 is readable at EL0 on macOS was false, because the read traps. The width-8 GPU rate drifts by itself between about 155 and 180 GB/s over minutes, so its absolute figures carry about ±5%. Not yet measured: whether a CPU core can do the width-8 arithmetic on what it reads, bit-exactly.
