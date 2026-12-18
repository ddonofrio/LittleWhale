# Test early prefill submission and explicit first-use preparation

The [cold clock measurements](2026-12-18-lwie-metal-scheduling-and-ffn-baseline.md) placed most of the first-request delay inside Metal's CPU driver scheduling interval. Two scratch tests followed. Neither altered Q8_0 storage, strict prefill, the default path, or generation.

## Asynchronous first-block submission

The candidate ended and submitted the first complete prompt block on the existing Metal queue, then encoded the remaining blocks without waiting on the CPU. Earlier commands were kept alive and checked before releasing scratch buffers. The experiment measured the entire request, not just the final command. Four fresh-process pairs were alternated per context on the same input IDs and model. All first IDs and output bytes matched.

| Prompt IDs | Previous median | Split median | Median paired gain | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 3.316 s | 3.348 s | -0.55% | 0/4 |
| 6,000 | 6.649 s | 6.654 s | +0.36% | 2/4 |

Submissions did not establish a reliable benefit, so the change was not integrated.

## Explicit first-use preparation

Each fresh process optionally ran a short prefix of the fixture, reset its context, then timed the first real 3,000-ID prompt. The model was loaded once. The process order was 0, 1, 257, 257, 1, 0 preparatory IDs. All real requests returned greedy ID 727. Model loading is excluded but the preparatory inference is accounted for separately and in the total.

| Preparatory IDs | Setup median | Real request median | Combined median |
| ---: | ---: | ---: | ---: |
| 0 | 0 ms | 3,547.2 ms | 3,547.2 ms |
| 1 | 706.0 ms | 2,842.6 ms | 3,548.7 ms |
| 257 | 967.2 ms | 2,875.2 ms | 3,842.4 ms |

One token moved the first-use cost ahead of the real request without reducing total elapsed time. The 257-ID setup increased total time. These two pairs per mode were diagnostic and are not a reason to hide setup in model loading or to claim higher throughput. No automatic warm-up was shipped.
