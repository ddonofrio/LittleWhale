"""How much information do the Q8_0 weights of the model file really carry?

Q8_0 stores blocks of 34 bytes: one FP16 scale and 32 signed 8-bit values. This reads every Q8_0 tensor of a GGUF
once and reports the zeroth-order entropy of the 8-bit values (bits per weight), per tensor group and in all, the
entropy of the magnitude, and how many values per block would fit in fewer bits. It changes nothing.

Usage: python3 q8_entropy.py MODEL.gguf PATH/TO/llama.cpp/gguf-py   (needs numpy)
"""
import sys, math, collections
import numpy as np
sys.path.insert(0, sys.argv[2])   # the gguf-py folder of a llama.cpp checkout
from gguf import GGUFReader

reader = GGUFReader(sys.argv[1])
groups = collections.defaultdict(lambda: np.zeros(256, dtype=np.int64))
fits = collections.defaultdict(lambda: np.zeros(9, dtype=np.int64))   # blocks whose 31 non-maximal values fit in b bits
blocks_total = collections.defaultdict(int)

def group_of(name):
    for key in ("ffn_gate", "ffn_up", "ffn_down", "token_embd", "output", "attn", "ssm"):
        if key in name: return key
    return "other"

def entropy(hist):
    p = hist[hist > 0] / hist.sum()
    return float(-(p * np.log2(p)).sum())

for t in reader.tensors:
    if t.tensor_type.name != "Q8_0":
        continue
    raw = np.asarray(t.data).reshape(-1).view(np.uint8)
    n = raw.size // 34
    q = raw[: n * 34].reshape(n, 34)[:, 2:].view(np.int8)
    g = group_of(t.name)
    step = 1 << 20
    for start in range(0, n, step):
        part = q[start:start + step]
        groups[g] += np.bincount(part.reshape(-1).view(np.uint8), minlength=256)
        mag = np.abs(part.astype(np.int16))
        second = np.sort(mag, axis=1)[:, -2]           # the largest magnitude after the block's maximum
        need = np.ceil(np.log2(second.astype(np.float64) + 1)).astype(np.int64) + 1   # sign bit included
        need = np.clip(need, 1, 8)
        fits[g] += np.bincount(need, minlength=9)
        blocks_total[g] += part.shape[0]

total = np.zeros(256, dtype=np.int64)
print(f"{'group':12s} {'weights':>14s} {'bits/weight':>12s} {'|q| bits':>9s} {'share of blocks whose other 31 values fit in <=7 / <=6 / <=5 bits':>70s}")
for g, h in sorted(groups.items(), key=lambda kv: -kv[1].sum()):
    total += h
    signed = h.view(np.int64)
    mags = np.zeros(129, dtype=np.int64)
    for v in range(256):
        s = v - 256 if v > 127 else v
        mags[abs(s)] += h[v]
    f = fits[g]; b = blocks_total[g]
    print(f"{g:12s} {int(h.sum()):14d} {entropy(h):12.3f} {entropy(mags):9.3f} {100*f[:8].sum()/b:22.1f}% {100*f[:7].sum()/b:8.1f}% {100*f[:6].sum()/b:8.1f}%")
print(f"{'all':12s} {int(total.sum()):14d} {entropy(total):12.3f}")
centre = total.copy(); order = np.argsort(-total)
print("most frequent values (signed, share):", ", ".join(f"{(int(v)-256 if v>127 else int(v))}:{100*total[v]/total.sum():.2f}%" for v in order[:8]))
print("share of values with |q| <= 15 / 31 / 63:", " / ".join(f"{100*sum(total[v] for v in range(256) if abs(v-256 if v>127 else v) <= m)/total.sum():.1f}%" for m in (15, 31, 63)))
