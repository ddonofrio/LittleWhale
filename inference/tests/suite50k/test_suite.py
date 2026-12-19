"""Model-free tests of the two-request suite: python3 -B -m unittest test_suite (from this folder)."""
import json
import unittest

import runner
import suite


class CutTest(unittest.TestCase):
    def test_exact_when_length_is_linear(self):
        self.assertEqual(suite.cut_to_length(lambda n: n + 37, 10_000, 5_000), 4_963)

    def test_takes_largest_cut_when_joins_merge(self):
        # Two cuts give the target: the join merges one token at N = 4_964.
        total = lambda n: n + 37 - (1 if n == 4_964 else 0)
        self.assertEqual(suite.cut_to_length(total, 10_000, 5_000), 4_964)

    def test_skips_lengths_that_jump(self):
        # 4_964 splits a character; from there on the join takes one ID less.
        total = lambda n: -1 if n == 4_964 else (n + 36 if n > 4_964 else n + 37)
        self.assertEqual(suite.cut_to_length(total, 10_000, 5_000), 4_963)

    def test_refuses_short_context(self):
        with self.assertRaises(ValueError):
            suite.cut_to_length(lambda n: n + 37, 100, 5_000)

    def test_refuses_when_no_cut_fits(self):
        with self.assertRaises(ValueError):
            suite.cut_to_length(lambda n: 2 * n, 10_000, 5_001)


class SourcesTest(unittest.TestCase):
    def test_code_files_halves_do_not_overlap(self):
        names = [f"m{i:02}.py" for i in range(10)] + ["README", "z.txt"]
        first, middle = suite.code_files(names, "first"), suite.code_files(names, "middle")
        self.assertEqual(first[0], "m00.py")
        self.assertEqual(middle[0], "m05.py")
        self.assertNotIn("README", first)

    def test_code_context_names_each_file(self):
        text = suite.code_context([("a.py", "x = 1\n\n"), ("b.py", "y = 2")])
        self.assertEqual(text, "# File: a.py\nx = 1\n\n# File: b.py\ny = 2\n\n")

    def test_prose_context_starts_at_marker_and_drops_footer(self):
        text = "head\r\nCapítulo uno\r\nEn un lugar\r\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\r\nlicense"
        self.assertEqual(suite.prose_context(text, "Capítulo uno"), "Capítulo uno\nEn un lugar\n")


class EditTest(unittest.TestCase):
    SOURCE = "def small(a):\n    return a\n\n\ndef big(self, value, other):\n" + \
             "".join(f"    x{i} = value + other\n" for i in range(70)) + "    return value\n"

    def test_picks_long_function_with_used_parameter(self):
        files = [("m.py", self.SOURCE, 100)]
        found = list(suite.edit_candidates(files, 60))
        self.assertEqual([(c["qualname"], c["param"]) for c in found], [("big", "value")])
        self.assertEqual(found[0]["offset"], 100 + len("def small(a):\n    return a\n\n\n"))
        self.assertEqual(found[0]["first_line"], "def big(self, value, other):")

    def test_refuses_function_near_the_end(self):
        files = [("m.py", self.SOURCE, 0)]
        with self.assertRaises(ValueError):
            suite.pick_edit(files, context_chars=len(self.SOURCE))

    def test_request_names_function_parameter_and_file(self):
        choice = dict(file="m.py", qualname="K.big", name="big", first_line="def big(self, value):",
                      param="value")
        text = suite.edit_request(choice)
        for part in ("`m.py`", "`K.big`", "`value`", "`value_param`", "`m_big.py`", "write_file"):
            self.assertIn(part, text)


class RatesTest(unittest.TestCase):
    def test_window_counts_tokens_after_the_first(self):
        step_ms = [10.0] * 1023
        step_ms = [10.0 * (i + 1) for i in range(1023)]  # 10 ms per step
        rates = suite.window_rates(step_ms, 2)
        self.assertAlmostEqual(rates["128"]["per_request_tok_s"], 100.0)
        self.assertAlmostEqual(rates["128"]["aggregate_tok_s"], 200.0)
        self.assertAlmostEqual(rates["1024"]["ms"], 10230.0)

    def test_short_run_has_no_long_window(self):
        self.assertEqual(set(suite.window_rates([5.0 * (i + 1) for i in range(200)], 1)), {"128"})


class LoopTest(unittest.TestCase):
    def test_finds_start_and_period(self):
        ids = list(range(100)) + [7, 8, 9, 10] * 20
        self.assertEqual(suite.first_loop(ids), (100, 4))

    def test_no_loop_in_new_text(self):
        self.assertIsNone(suite.first_loop(list(range(1000))))

    def test_short_repetition_is_not_a_loop(self):
        self.assertIsNone(suite.first_loop(list(range(100)) + [5, 5, 5]))

    def test_first_difference(self):
        self.assertIsNone(suite.first_difference([1, 2, 3], [1, 2, 3]))
        self.assertEqual(suite.first_difference([1, 2, 3], [1, 5, 3]), 1)
        self.assertEqual(suite.first_difference([1, 2], [1, 2, 3]), 2)

    def test_eos(self):
        self.assertEqual(suite.first_eos([1, 2, 248046, 3]), 2)
        self.assertIsNone(suite.first_eos([1, 2]))


class ReferenceTextTest(unittest.TestCase):
    def test_tool_content_open_and_closed(self):
        call = "<tool_call>\n<function=write_file>\n<parameter=content>\n# Title\nText\n</parameter>\n"
        self.assertEqual(suite.tool_content(call), "# Title\nText")
        self.assertEqual(suite.tool_content("<parameter=content>\n# Title\nTe"), "# Title\nTe")
        self.assertIsNone(suite.tool_content("plain text"))

    def test_follow_reference(self):
        ref = "one two three four five six seven eight"
        r = suite.follow_reference("one two THREE four five six", ref)
        self.assertEqual(r["prefix_words"], 2)
        self.assertAlmostEqual(r["matched_fraction"], 5 / 6)
        self.assertEqual(r["first_difference"], "THREE four five six")


class LogTest(unittest.TestCase):
    LOG = """load_tensors:   CPU_Mapped model buffer size =  1030.62 MiB
load_tensors:  MTL0_Mapped model buffer size =  7260.99 MiB
llama_context: n_ctx                 = 102144
llama_context: n_ctx_seq             = 51072
llama_context: flash_attn            = auto
llama_context: kv_unified            = false
llama_kv_cache:       MTL0 KV buffer size =  3192.00 MiB
llama_kv_cache: size = 3192.00 MiB ( 51072 cells,   8 layers,  2/2 seqs), K (f16): 1596.00 MiB, V (f16): 1596.00 MiB
llama_memory_recurrent:       MTL0 RS buffer size =   100.50 MiB
sched_reserve:       MTL0 compute buffer size =   112.02 MiB
sched_reserve:        CPU compute buffer size =    40.02 MiB
"""

    def test_memory(self):
        m = suite.memory_from_log(self.LOG)
        self.assertAlmostEqual(m["model_mib"], 8291.61)
        self.assertAlmostEqual(m["kv_mib"], 3192.0)
        self.assertAlmostEqual(m["recurrent_mib"], 100.5)
        self.assertAlmostEqual(m["compute_mib"], 152.04)

    def test_context_lines(self):
        c = suite.context_lines(self.LOG)
        self.assertEqual(c["n_ctx_seq"], "51072")
        self.assertEqual(c["flash_attn"], "auto")
        self.assertEqual((c["k_type"], c["v_type"]), ("f16", "f16"))


class ResultTest(unittest.TestCase):
    def test_prefill_summary(self):
        raw = {"phases": [
            {"kind": "pair", "total_ms": 1000.0, "first_token_ms": [990.0, 1000.0], "tokens": 4000},
            {"kind": "pair", "total_ms": 1100.0, "first_token_ms": [1090.0, 1100.0], "tokens": 4000},
            {"kind": "alone-a", "total_ms": 400.0, "first_token_ms": [400.0], "tokens": 2000},
        ]}
        s = runner.summarize_prefill(raw)
        self.assertEqual(s["pair"]["both_first_token_ms"]["median"], 1050.0)
        self.assertEqual(s["pair"]["tok_s"]["max"], 4000.0)
        self.assertEqual(s["alone-a"]["both_first_token_ms"]["n"], 1)

    def test_generation_summary_checks_repeats(self):
        steps = [10.0 * (i + 1) for i in range(1023)]
        run = lambda rep, ids: {"kind": "pair", "rep": rep, "step_ms": steps, "sample_ms": [1.0] * 1023,
                                "decode_ms": [9.0] * 1023,
                                "seqs": [{"seq": 0, "ids": ids}, {"seq": 1, "ids": ids}]}
        same = list(range(1024))
        s = runner.summarize_generation({"setting": {"name": "greedy"}, "runs": [run(1, same), run(2, same)]})
        self.assertTrue(s["pair"]["repeats_identical"])
        self.assertAlmostEqual(s["pair"]["windows"]["128"]["aggregate_tok_s"]["median"], 200.0)
        self.assertAlmostEqual(s["pair"]["sample_ms_per_step"]["median"], 1.0)
        other = same[:500] + [0] * 524
        s = runner.summarize_generation({"setting": {"name": "greedy"}, "runs": [run(1, same), run(2, other)]})
        self.assertFalse(s["pair"]["repeats_identical"])

    def test_server_summary(self):
        # Request 0: first token at 1,000 ms, then 4 tokens per 100 ms chunk; request 1 starts at 1,500 ms.
        times0 = [(1, 1000.0)] + [(1 + 4 * i, 1000.0 + 100 * i) for i in range(1, 300)]
        times1 = [(1, 1500.0)] + [(1 + 4 * i, 1500.0 + 100 * i) for i in range(1, 300)]
        raw = {"requests": [
            {"prompt": "a", "ids": [0] * 1197, "token_times_ms": times0,
             "timings": {"prompt_ms": 990.0, "predicted_per_second": 40.0, "draft_n": 100, "draft_n_accepted": 75}},
            {"prompt": "b", "ids": [0] * 1197, "token_times_ms": times1, "timings": {}}]}
        s = runner.summarize_server(raw)
        self.assertEqual(s["both_first_token_ms"], 1500.0)
        self.assertAlmostEqual(s["requests"][0]["windows"]["129"]["per_request_tok_s"] if "129" in
                               s["requests"][0]["windows"] else s["requests"][0]["windows"]["128"]["per_request_tok_s"],
                               127 / 3.2)
        self.assertAlmostEqual(s["requests"][0]["acceptance"], 0.75)
        self.assertAlmostEqual(s["aggregate_tok_s_while_both_generate"], 80.0, delta=1.0)


if __name__ == "__main__":
    unittest.main()
