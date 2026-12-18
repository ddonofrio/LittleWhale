# Attribute long FP16 prefill time to FFN projections

The test used the published opt-in FP16 route, OmniCoder Q8_0 and FP16 K/V. The prompt had 6,000 IDs, repeating the Python fixture. The control and instrumented process returned identical first ID 12,237 and bytes, in 6.303 s and 6.326 s respectively. These times were a single pair and not a throughput estimate.

The device supported timestamp samples at Metal encoder boundaries, but not individual dispatch boundaries. Instrumentation sampled 55 of 1,170 FP16 projections. It split the sample into operand preparation and multiplication without host waits between those stages. Each reported total was estimated by weighting each stage sample mean by the number of projections of that shape. All samples were valid. Values are estimates, not direct exclusive percentages of uninstrumented wall time.

| Sampled phase | Estimated GPU time | FFN shapes only |
| --- | ---: | ---: |
| Multiplication | 3.182 s | 2.215 s |
| Operand preparation | 0.609 s | 0.406 s |

The FFN shape attribution covered gate/up (12,288 by 4,096) and down (4,096 by 12,288). The results directed the investigation toward FFN multiplication rather than repeatedly retuning attention.

## Rejected or isolated controls

- Grouping neighboring matrix output rows to reuse activation tiles lost 0.56% median paired time in three cold pairs at 6,000 and about 0.90% in four warm pairs, slower in every warm pair. First IDs and output bytes agreed in the cold trials; the warm run verified the first IDs.
- The FP16 gate/up plus SiLU fused kernel agreed bit for bit with separate dispatches on the two synthetic shapes. The 64×64 variant saved 2.3% at 384 positions (3.271 to 3.196 ms), but lost 8.8% at 1,024 (8.482 to 9.227 ms). It was not integrated.
- Metal Performance Shaders used FP16 operands and an FP32 result in the synthetic tests. It matched the cancellation sentinel and the sampled Float64 reference to less than 1e-6 absolute across three shapes. At 1,024 positions its strongest isolated result was the FFN down shape, 4.243 to 4.052 ms (4.5% lower median GPU time).
- Substituting MPS only for eligible FFN down projections did not replicate the isolated gain. At 6,000 IDs, four alternated fresh-process pairs went from 6.356 s to 6.403 s in unpaired medians; the median paired change was -0.04%. All first IDs and bytes matched. This path was not integrated.
