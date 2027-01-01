# A coarser model in the form LWIE loads

LWIE's Qwen3.5 module loads one form of a model: a GGUF file with Q8_0 matrices and F32 scales. The experiment records OmniCoder-9B in that form, which loses very little against the original weights. To ask what the token uncertainty does in a model that quantization has damaged more, `requantize.py` writes a file that LWIE loads as it is and whose weights are coarser.

```sh
python3 requantize.py <reference q8_0.gguf> <output.gguf> --from <another quantization.gguf>
python3 requantize.py <reference q8_0.gguf> <output.gguf> --bits 4
```

The output is a copy of the reference with the bytes of every tensor written again. Its header, and so every key, name, type, shape and offset, is the reference's, byte for byte; only the values differ.

| Option | Where the values come from |
|---|---|
| `--from` | Another file of the same model, such as its `q4_k_m`: each tensor is read back to floating point and stored in the type the reference gives it. The two files must hold the same tensors with the same shapes; otherwise nothing is written and every difference is listed |
| `--bits` | The reference itself: each Q8_0 matrix is rounded to that many bits, 2 to 7, in blocks of 32 with one scale each, the way Q4_0 does it with four. The F32 tensors are kept. It needs no second file and gives a ladder of damage, but it is plain rounding: at the same number of bits a published K quantization keeps more |

Beside the output it writes `<output>.json`: the name, size and SHA-256 of each file, the number of tensors by the type they were read from and stored as, and the largest rounding of the second storing, as a share of the largest value of its block of 32.

## What the result is and is not

- The values are those of the coarser quantization within the rounding of Q8_0: at most 1/254 of the largest value of each block of 32, and the block's scale kept as a half float. Against the loss of a 4-bit quantization that is small, and the record says how large it was.
- It measures what the coarser weights do to the model's replies and to its uncertainty. It says nothing of the speed or the memory of a real coarser file: the output is as large as the reference and runs as fast.
- The output keeps the reference's metadata, its name and file type included. The record beside it is what says where the values came from; keep the two together.

## What it needs

Python 3 with `gguf` and `numpy` (`pip install gguf`), and free disk for the output, which is as large as the reference. The largest matrix is read in parts, so memory stays within a few hundred megabytes.

## Checked so far

On 1 Jan 2027, against the headers of the files of `Tesslate/OmniCoder-9B-GGUF` on Hugging Face: `q4_k_m` and `q2_k` hold the same 427 tensors, with the same names and shapes, as `q8_0`, so both fit it. `q4_k_m` holds 201 matrices as Q4_K and 49 as Q6_K. The first 4,000 rows of `output.weight` read back from `q4_k_m` follow those of `q8_0` with a correlation of 0.9998. A whole file has not been written yet, and no model made this way has been loaded.
