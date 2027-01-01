"""The weights of another quantization in the reference's form, on small files written here."""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from gguf import GGMLQuantizationType as Kind
from gguf import GGUFReader, GGUFWriter
from gguf.quants import dequantize, quantize

from requantize import Mismatch, coarsen, requantize

ROWS, COLUMNS = 6, 512
# The rounding of Q8_0 as a share of the largest value of a block of 32: half a step of 1/127, and the scale kept as a half float.
ROUNDING = 1 / 254 + 1 / 1024


def blocks_q4_k(random, rows, columns):
    """Valid Q4_K bytes with small scales: two half floats, twelve bytes of scales and 128 of codes for 256 values."""
    blocks = random.integers(0, 256, size=(rows, columns // 256, 144), dtype=np.uint8)
    blocks[..., :4] = np.frombuffer(np.array([0.002, 0.001], dtype="<f2").tobytes(), dtype=np.uint8)
    return blocks.reshape(rows, -1)


def write(path, tensors, note="reference"):
    writer = GGUFWriter(path, "test")
    writer.add_string("general.note", note)
    writer.add_uint32("test.count", 7)
    for name, data, kind in tensors:
        # The bytes of a quantized tensor carry its shape.
        writer.add_tensor(name, data, raw_dtype=kind)
    writer.write_header_to_file()
    writer.write_kv_data_to_file()
    writer.write_tensors_to_file()
    writer.close()


class Requantize(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        random = np.random.default_rng(1)
        self.matrix = random.normal(size=(ROWS, COLUMNS)).astype(np.float32)
        self.coarse = quantize(random.normal(size=(ROWS, COLUMNS)).astype(np.float32), Kind.Q4_0)
        self.k = blocks_q4_k(random, ROWS, COLUMNS)
        self.vector = random.normal(size=COLUMNS).astype(np.float32)
        self.reference = [
            ("a.weight", quantize(self.matrix, Kind.Q8_0), Kind.Q8_0),
            ("b.weight", quantize(self.matrix * 2, Kind.Q8_0), Kind.Q8_0),
            ("c.bias", self.vector, None),
        ]
        self.other = [("a.weight", self.coarse, Kind.Q4_0), ("b.weight", self.k, Kind.Q4_K), ("c.bias", self.vector + 1, None)]
        write(self.folder / "reference.gguf", self.reference)
        write(self.folder / "other.gguf", self.other, note="other")

    def paths(self, other="other.gguf"):
        return [str(self.folder / name) for name in ("reference.gguf", "output.gguf", other)]

    def test_the_output_has_the_reference_s_form_and_the_other_file_s_values(self):
        record = requantize(*self.paths())
        reference, output = GGUFReader(self.paths()[0]), GGUFReader(self.paths()[1])
        # The header, and with it every key, name, type and offset, is the reference's.
        self.assertEqual([(t.name, t.tensor_type, list(t.shape), int(t.data_offset)) for t in output.tensors], [(t.name, t.tensor_type, list(t.shape), int(t.data_offset)) for t in reference.tensors])
        self.assertEqual(bytes(output.fields["general.note"].parts[-1]), b"reference")
        self.assertEqual(Path(self.paths()[1]).stat().st_size, Path(self.paths()[0]).stat().st_size)
        stored = {tensor.name: tensor for tensor in output.tensors}
        for name, source, kind in (("a.weight", self.coarse, Kind.Q4_0), ("b.weight", self.k, Kind.Q4_K)):
            wanted = dequantize(source, kind)
            got = dequantize(np.asarray(stored[name].data), Kind.Q8_0)
            limit = np.abs(wanted.reshape(-1, 32)).max(axis=1, keepdims=True) * ROUNDING + 1e-7
            self.assertTrue((np.abs(got - wanted).reshape(-1, 32) <= limit).all(), name)
            # And not the reference's own values.
            self.assertGreater(float(np.abs(got - self.matrix).max()), 0.1, name)
        np.testing.assert_array_equal(np.asarray(stored["c.bias"].data), self.vector + 1)
        self.assertEqual([record["tensors"], record["stored_as"], record["read_from"]], [3, {"Q8_0": 2, "F32": 1}, {"Q4_0": 1, "Q4_K": 1, "F32": 1}])
        self.assertLess(record["largest_rounding_as_share_of_block_maximum"], ROUNDING)
        self.assertEqual(json.loads(Path(self.paths()[1] + ".json").read_text()), record)
        self.assertEqual(record["values"]["file"], "other.gguf")
        self.assertEqual(record["reference"]["bytes"], record["output"]["bytes"])

    def test_a_matrix_larger_than_one_chunk_is_written_whole(self):
        import requantize as module
        before, module.CHUNK = module.CHUNK, COLUMNS * 2
        try:
            requantize(*self.paths())
        finally:
            module.CHUNK = before
        stored = {tensor.name: tensor for tensor in GGUFReader(self.paths()[1]).tensors}
        wanted = dequantize(self.coarse, Kind.Q4_0)
        self.assertLess(float(np.abs(dequantize(np.asarray(stored["a.weight"].data), Kind.Q8_0) - wanted).max()), float(np.abs(wanted).max()) * ROUNDING)

    def test_files_that_do_not_hold_the_same_tensors_are_refused(self):
        wrong = [("a.weight", quantize(self.matrix[:, :256], Kind.Q4_0), Kind.Q4_0), ("c.bias", self.vector, None), ("d.extra", self.vector, None)]
        write(self.folder / "wrong.gguf", wrong)
        with self.assertRaises(Mismatch) as raised:
            requantize(*self.paths("wrong.gguf"))
        message = str(raised.exception)
        for part in ("a.weight: shape", "b.weight: not in the other file", "d.extra: not in the reference"):
            self.assertIn(part, message)
        self.assertFalse(Path(self.paths()[1]).exists())

    def test_four_bits_are_the_values_of_q4_0(self):
        values = np.random.default_rng(2).normal(size=(4, 96)).astype(np.float32)
        values[1, :32] = 0
        np.testing.assert_array_equal(coarsen(values, 4), dequantize(quantize(values, Kind.Q4_0), Kind.Q4_0))
        # Fewer bits leave fewer levels, and the values further from where they were.
        distances = [float(np.abs(coarsen(values, bits) - values).mean()) for bits in (7, 5, 3, 2)]
        self.assertEqual(distances, sorted(distances))
        self.assertLessEqual(len(np.unique(coarsen(values[:1, :32], 2))), 4)

    def test_with_bits_the_reference_s_own_matrices_are_rounded_and_the_rest_is_kept(self):
        reference, output = self.paths()[:2]
        record = requantize(reference, output, bits=3)
        stored = {tensor.name: tensor for tensor in GGUFReader(output).tensors}
        own = dequantize(quantize(self.matrix, Kind.Q8_0), Kind.Q8_0)
        wanted = coarsen(own, 3)
        got = dequantize(np.asarray(stored["a.weight"].data), Kind.Q8_0)
        limit = np.abs(wanted.reshape(-1, 32)).max(axis=1, keepdims=True) * ROUNDING + 1e-7
        self.assertTrue((np.abs(got - wanted).reshape(-1, 32) <= limit).all())
        self.assertLessEqual(max(len(np.unique(block)) for block in np.round(got.reshape(-1, 32) / np.abs(got.reshape(-1, 32)).max(axis=1, keepdims=True), 2)), 8)
        np.testing.assert_array_equal(np.asarray(stored["c.bias"].data), self.vector)
        self.assertEqual(record["values"], {"bits": 3})
        self.assertEqual(record["read_from"], {"Q8_0": 2, "F32": 1})

    def test_one_source_of_values_is_asked_for(self):
        reference, output, other = self.paths()
        for arguments in ({}, {"other_path": other, "bits": 4}, {"bits": 8}, {"bits": 1}):
            with self.assertRaises(ValueError):
                requantize(reference, output, **arguments)


if __name__ == "__main__":
    unittest.main()
