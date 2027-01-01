"""Stores coarser weights of a model in the form of a reference file.

LWIE's Qwen3.5 module reads only Q8_0 matrices. To run a model with the weights of a coarser quantization, this script
copies the reference Q8_0 file and writes coarser values into each tensor, stored again in the tensor's own type in the
reference. The result has the reference's header, names, types and sizes byte for byte. The values come from another
file of the same model, such as its Q4_K_M, or from the reference itself with its matrices rounded to a number of bits.

    python3 requantize.py <reference.gguf> <output.gguf> --from <other.gguf>
    python3 requantize.py <reference.gguf> <output.gguf> --bits 4
"""

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
from gguf import GGMLQuantizationType, GGUFReader
from gguf.quants import dequantize, quantize

# The types of a reference tensor that this script can store again.
STORED = (GGMLQuantizationType.Q8_0, GGMLQuantizationType.F32, GGMLQuantizationType.F16)
# Values read back at once, so that the largest matrix does not have to be held whole as floating point.
CHUNK = 1 << 25


class Mismatch(Exception):
    """The two files do not hold the same tensors, or the reference holds a type this script cannot store."""


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 24), b""):
            digest.update(block)
    return digest.hexdigest()


def compare(reference, other):
    """The tensors of both files by name, in the reference's order. Raises Mismatch with every difference."""
    theirs = {tensor.name: tensor for tensor in other.tensors}
    problems = []
    for tensor in reference.tensors:
        match = theirs.pop(tensor.name, None)
        if match is None:
            problems.append(f"{tensor.name}: not in the other file")
        elif list(tensor.shape) != list(match.shape):
            problems.append(f"{tensor.name}: shape {list(tensor.shape)} in the reference, {list(match.shape)} in the other file")
        elif tensor.tensor_type not in STORED:
            problems.append(f"{tensor.name}: the reference holds it as {tensor.tensor_type.name}, which cannot be stored again")
    problems += [f"{name}: not in the reference" for name in theirs]
    if problems:
        raise Mismatch("\n".join(problems))
    theirs = {tensor.name: tensor for tensor in other.tensors}
    return [(tensor, theirs[tensor.name]) for tensor in reference.tensors]


def values_of(tensor, start, stop):
    """Rows `start` to `stop` of a tensor's first stored axis as float32, whatever its type."""
    part = tensor.data[start:stop]
    if tensor.tensor_type in (GGMLQuantizationType.F32, GGMLQuantizationType.F16):
        return np.asarray(part, dtype=np.float32)
    return dequantize(np.asarray(part), tensor.tensor_type)


def coarsen(values, bits):
    """
    Values rounded to `bits` bits in blocks of 32, the way Q4_0 does it with four: each block keeps one scale, the value
    of largest size over minus half the number of levels, as a half float, and each value the nearest level.
    """
    blocks = values.reshape(-1, 32)
    half = 1 << (bits - 1)
    largest = np.take_along_axis(blocks, np.abs(blocks).argmax(axis=1, keepdims=True), axis=1)
    scale = largest / -half
    with np.errstate(divide="ignore"):
        inverse = np.where(scale == 0, 0, 1 / scale)
    levels = np.clip(np.trunc(blocks * inverse + np.float32(half + 0.5)), 0, 2 * half - 1)
    # The levels are found with the scale as it is, and the scale is then kept as a half float.
    return ((levels - half) * scale.astype(np.float16).astype(np.float32)).astype(np.float32).reshape(values.shape)


def stored_as(values, kind):
    """The bytes of float32 values in a type of the reference."""
    if kind == GGMLQuantizationType.Q8_0:
        return np.ascontiguousarray(quantize(values, kind)).tobytes()
    return values.astype("<f4" if kind == GGMLQuantizationType.F32 else "<f2").tobytes()


def requantize(reference_path, output_path, other_path=None, bits=None):
    """
    Writes the output file and returns what the record beside it says. The values are those of the file at `other_path`,
    or, with `bits`, those of the reference with every Q8_0 tensor rounded to that many bits.
    """
    if (other_path is None) == (bits is None):
        raise ValueError("give another file or a number of bits, and not both")
    if bits is not None and not 2 <= bits <= 7:
        raise ValueError("the number of bits is from 2 to 7")
    reference = GGUFReader(reference_path)
    pairs = compare(reference, reference if other_path is None else GGUFReader(other_path))
    shutil.copyfile(reference_path, output_path)
    kinds, from_kinds, largest = {}, {}, 0.0
    with open(output_path, "r+b") as output:
        for target, source in pairs:
            rows = target.data.shape[0] if target.data.ndim > 1 else 1
            per_row = max(1, int(target.n_elements) // rows)
            step = max(1, CHUNK // per_row) if target.data.ndim > 1 else rows
            output.seek(int(target.data_offset))
            written = 0
            for start in range(0, rows, step):
                values = values_of(source, start, start + step) if target.data.ndim > 1 else values_of(source, None, None)
                if bits is not None and target.tensor_type == GGMLQuantizationType.Q8_0:
                    values = coarsen(values, bits)
                if not np.isfinite(values).all():
                    raise Mismatch(f"{target.name}: a value to store is not finite")
                data = stored_as(values, target.tensor_type)
                output.write(data)
                written += len(data)
                if target.tensor_type == GGMLQuantizationType.Q8_0:
                    # How far the stored values are from those of the other file, as a share of the largest in their block.
                    back = dequantize(np.frombuffer(data, dtype=np.uint8).reshape(-1, 34), target.tensor_type).reshape(-1, 32)
                    blocks = values.reshape(-1, 32)
                    top = np.abs(blocks).max(axis=1)
                    share = np.abs(back - blocks).max(axis=1)[top > 0] / top[top > 0]
                    largest = max(largest, float(share.max()) if share.size else 0.0)
            if written != int(target.n_bytes):
                raise Mismatch(f"{target.name}: {written} bytes written where the reference holds {int(target.n_bytes)}")
            kinds[target.tensor_type.name] = kinds.get(target.tensor_type.name, 0) + 1
            from_kinds[source.tensor_type.name] = from_kinds.get(source.tensor_type.name, 0) + 1
    start = int(min(tensor.data_offset for tensor in reference.tensors))
    with open(reference_path, "rb") as first, open(output_path, "rb") as second:
        if first.read(start) != second.read(start):
            raise Mismatch("the output's header differs from the reference's")
    record = {
        "reference": {"file": Path(reference_path).name, "bytes": Path(reference_path).stat().st_size, "sha256": sha256(reference_path)},
        "values": {"bits": bits} if other_path is None else {"file": Path(other_path).name, "bytes": Path(other_path).stat().st_size, "sha256": sha256(other_path)},
        "output": {"file": Path(output_path).name, "bytes": Path(output_path).stat().st_size, "sha256": sha256(output_path)},
        "tensors": len(pairs), "stored_as": kinds, "read_from": from_kinds,
        "largest_rounding_as_share_of_block_maximum": largest,
    }
    Path(str(output_path) + ".json").write_text(json.dumps(record, indent=2) + "\n")
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Stores coarser weights of a model in the form of a reference file.")
    parser.add_argument("reference", help="the Q8_0 file whose form the output takes")
    parser.add_argument("output", help="the file to write; its record is written beside it with .json added")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--from", dest="other", help="another quantization of the same model, whose values are stored")
    source.add_argument("--bits", type=int, help="round the reference's own matrices to this many bits, 2 to 7")
    options = parser.parse_args()
    try:
        print(json.dumps(requantize(options.reference, options.output, options.other, options.bits), indent=2))
    except (Mismatch, ValueError) as problem:
        sys.exit(f"Nothing was written that can be used:\n{problem}")
