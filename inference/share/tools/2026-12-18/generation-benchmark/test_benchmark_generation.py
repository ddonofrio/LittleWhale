"""Checks for the generation benchmark's parsing, pairing and refusal rules."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import benchmark_generation as bench

IDS = list(range(100))
LWIE_LOG = (
    "backend=LWIE/Metal gguf_bytes=1\n"
    "input_ids=[1, 2, 3]\n"
    f"output_ids={IDS}\n"
    "output_hex=00\n"
    "load_ms=10.0\n"
    "first_token_ms=250.0 decode_ms=3000.0 decode_tokens=99\n"
    "generation_ms=3250.0 tokens=100\n"
)
LLAMA_LOG = (
    "llama_context: flash_attn = auto\n"
    "LLAMA_GEN first_token_ms=200 decode_ms=2970 decode_tokens=99 perf_prompt_ms=190 "
    "perf_prompt_tokens=3 perf_eval_ms=2900 perf_eval_tokens=99 input_tokens=3\n"
    f"output_ids={IDS}\n"
)


class ParseTests(unittest.TestCase):
    def test_lwie_log_gives_rate_after_the_first_token(self):
        run = bench.parse_lwie(LWIE_LOG, [1, 2, 3])
        self.assertEqual(run["ids"], IDS)
        self.assertAlmostEqual(run["first_token_ms"], 250.0)
        self.assertAlmostEqual(run["tok_s"], 33.0)

    def test_lwie_log_with_other_input_is_refused(self):
        with self.assertRaisesRegex(ValueError, "input IDs"):
            bench.parse_lwie(LWIE_LOG, [1, 2])

    def test_llama_log_gives_rate_and_its_own_eval_rate(self):
        run = bench.parse_llama(LLAMA_LOG, 3)
        self.assertEqual(run["ids"], IDS)
        self.assertAlmostEqual(run["tok_s"], 99 / 2.970)
        self.assertAlmostEqual(run["perf_tok_s"], 99 / 2.900)
        self.assertAlmostEqual(run["first_token_ms"], 200.0)

    def test_short_generation_is_refused(self):
        log = LWIE_LOG.replace(f"output_ids={IDS}", "output_ids=[5, 6]")
        with self.assertRaisesRegex(ValueError, "100"):
            bench.parse_lwie(log, [1, 2, 3])


class PairTests(unittest.TestCase):
    def test_noise_threshold_is_twice_the_median_absolute_paired_difference(self):
        pairs = [(100.0, 101.0), (100.0, 99.0), (100.0, 103.0)]
        floor = bench.noise_floor(pairs)
        self.assertAlmostEqual(floor["threshold_pct"], 2.0)
        self.assertAlmostEqual(floor["median_abs_pct"], 1.0)

    def test_paired_difference_is_relative_to_the_reference(self):
        diff = bench.paired_pct([(30.0, 33.0), (30.0, 27.0)])
        self.assertEqual(diff, dict(median=0.0, min=-10.0, max=10.0))

    def test_pair_order_alternates(self):
        self.assertEqual(bench.pair_order("lwie", "llama", 0), ("lwie", "llama"))
        self.assertEqual(bench.pair_order("lwie", "llama", 1), ("llama", "lwie"))


class ModeTests(unittest.TestCase):
    def test_prefers_the_fastest_mode_that_matches_on_every_case(self):
        matches = {"a": {"fp16": False, "hybrid": True, "serial": True},
                   "b": {"fp16": True, "hybrid": True, "serial": True}}
        self.assertEqual(bench.choose_mode(matches), "hybrid")

    def test_no_common_mode_is_none(self):
        matches = {"a": {"fp16": False, "hybrid": True, "serial": False},
                   "b": {"fp16": True, "hybrid": False, "serial": False}}
        self.assertIsNone(bench.choose_mode(matches))


class SummaryTests(unittest.TestCase):
    def test_summary_written_only_when_every_check_passed(self):
        with tempfile.TemporaryDirectory() as work:
            out = Path(work)
            bench.finish(out, dict(result=1), failures=["quijote-short pair 2: IDs differ"])
            self.assertFalse((out / "summary.json").exists())
            self.assertIn("IDs differ", (out / "failures.txt").read_text())
            bench.finish(out, dict(result=1), failures=[])
            self.assertEqual(json.loads((out / "summary.json").read_text()), dict(result=1))

    def test_reuses_the_prefill_runner_guards(self):
        import benchmark_prefill
        self.assertIs(bench.verify_idle, benchmark_prefill.verify_idle)
        self.assertIs(bench.exclusive_run, benchmark_prefill.exclusive_run)

    def test_every_run_checks_the_machine_first(self):
        with tempfile.TemporaryDirectory() as work:
            with patch.object(bench, "verify_idle", side_effect=RuntimeError("Another model")):
                with self.assertRaisesRegex(RuntimeError, "Another model"):
                    bench.run_once(Path(work) / "x.log", ["true"], {}, set())
            self.assertFalse((Path(work) / "x.log").exists())


if __name__ == "__main__":
    unittest.main()
