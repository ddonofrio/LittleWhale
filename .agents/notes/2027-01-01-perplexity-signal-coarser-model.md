# The token-uncertainty experiment can write a coarser model in the form LWIE loads

[`experiments/perplexity-signal/quantization/`](../../experiments/perplexity-signal/quantization/README.md) was added. Its `requantize.py` copies the Q8_0 file of a model and writes coarser values into every tensor, taken from another quantization of the same model (`--from`) or from the reference itself with its matrices rounded to a number of bits (`--bits`).

The experiment recorded OmniCoder-9B as Q8_0, which loses very little, and the maintainer asked what the uncertainty does in a model that quantization has damaged more. LWIE's Qwen3.5 module loaded Q8_0 matrices alone, so a published Q4_K_M file could not be loaded. Storing its values again as Q8_0 gave a file that LWIE loads with no change to LWIE, at the cost of a second rounding of at most 1/254 of each block's largest value, which the record beside the output reports.

The script was written in Python, unlike the rest of the experiment, because the library that reads every quantization of a GGUF file is Python. It needs `gguf` and `numpy` from the machine and added no package to the repository.

The headers of the published `q4_k_m` and `q2_k` files of the model fitted the `q8_0` one tensor for tensor. Left for later: no whole file had been written with it and no model made this way had been loaded, which is the next step on the Apple machine.
