import copy
import json
from pathlib import Path
import tempfile
import unittest

import matched


WORKLOAD = dict(
    case="coding-new", scale="full", mode="plain", setting={"name": "greedy"}, concurrency=2,
    ignore_eos=True, clock="engine-pair-v1", model_sha256="b" * 64, prompt_sha256=["a" * 64, "c" * 64],
    capacity=51200, inputs=[50000, 50000], output=3, machine={"id": "test"}, test_set=["coding-new"],
    reference_schedule=dict(schedule="interleaved", n_batch=2048, n_ubatch=512),
)


def run(rep, multiplier=1):
    return dict(rep=rep, output_ids=[[1, 2, 3], [4, 5, 6]], peak_rss_bytes=1000000,
                requests=[dict(prefill_start_ms=2, prefill_end_ms=60, first_ms=61, last_ms=130),
                          dict(prefill_start_ms=42, prefill_end_ms=80, first_ms=81, last_ms=150)]
                if multiplier == 1 else [
                    dict(prefill_start_ms=2 * multiplier, prefill_end_ms=60 * multiplier,
                         first_ms=61 * multiplier, last_ms=130 * multiplier),
                    dict(prefill_start_ms=42 * multiplier, prefill_end_ms=80 * multiplier,
                         first_ms=81 * multiplier, last_ms=150 * multiplier),
                ])


def measurement(name, multiplier=1):
    return dict(engine=name, workload=copy.deepcopy(WORKLOAD), build=name + "1",
                evidence="raw/" + name, runs=[run(i, multiplier) for i in [1, 2, 3]])


def plan():
    return dict(repetitions=3, expected_effect=dict(prefill_ms=10, prefill_tps=100,
                ttft_ms=10, generation_ms=10, generation_ms_per_token=10, generation_tps=10,
                active_generation_tps=10, end_to_end_ms=10, peak_rss_bytes=100000))


class MatchedTest(unittest.TestCase):
    def test_intervals_use_one_clock_and_dont_sum_overlaps(self):
        values = matched.metrics(WORKLOAD, run(1))
        self.assertAlmostEqual(values["A"]["prefill_ms"], 58)
        self.assertAlmostEqual(values["B"]["ttft_ms"], 81)
        self.assertAlmostEqual(values["A"]["generation_tps"], 2 * 1000 / 69)
        self.assertAlmostEqual(values["pair"]["prefill_tps"], 100000 * 1000 / 80)
        self.assertAlmostEqual(values["pair"]["generation_tps"], 4 * 1000 / 69)
        self.assertAlmostEqual(values["pair"]["end_to_end_ms"], 150)

    def test_local_prompt_rates_require_the_same_service_schedule(self):
        stock, first, variant = measurement("llama"), measurement("lwie"), measurement("lwie")
        # A and B arrive together. One engine overlaps their prompts. The
        # other finishes A before it begins processing B.
        for rep in variant["runs"]:
            rep["requests"][1]["prefill_start_ms"] = 61
        result = matched.compare(stock, variant, plan())
        keys = {(r["request"], r["metric"]) for r in result["rows"]}
        for request in ("A", "B"):
            self.assertNotIn((request, "prefill_ms"), keys)
            self.assertNotIn((request, "prefill_tps"), keys)
            self.assertIn((request, "ttft_ms"), keys)
        self.assertIn(("pair", "prefill_ms"), keys)
        self.assertIn(("pair", "prefill_tps"), keys)
        self.assertTrue(any("service schedules" in reason for reason in result["reasons"]))
        self.assertEqual(matched.metrics(WORKLOAD, variant["runs"][0])["B"]["prefill_ms"], 19)
        exp = dict(experiment="S01", date="2026-12-19", result=variant, decision="measured")
        rows = matched.history([dict(stock=stock, starting=first, variants=[exp], plan=plan())])
        self.assertFalse(any(r["request"] != "pair" and r["metric"].startswith("prefill") for r in rows))

    def test_prompt_schedule_changes_inside_repetitions_exclude_local_rates(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        for record in (stock, lwie):
            record["runs"][1]["requests"][1]["prefill_start_ms"] = 61
        result = matched.compare(stock, lwie, plan())
        self.assertTrue(any("service schedules" in reason for reason in result["reasons"]))
        self.assertFalse(any(r["request"] != "pair" and r["metric"].startswith("prefill")
                             for r in result["rows"]))

    def test_one_token_difference_in_one_lane_of_one_rep_excludes_all_rows(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        lwie["runs"][1]["output_ids"][1][-1] += 1
        self.assertEqual(matched.compare(stock, lwie, plan())["rows"], [])
        self.assertIn("request B", matched.compare(stock, lwie, plan())["reasons"][0])

    def test_same_test_set_capacity_reps_and_all_clocks(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        for key, value in [("test_set", ["coding-new", "trite"]), ("capacity", 52000), ("clock", "mixed"),
                           ("reference_schedule", dict(schedule="interleaved", n_batch=1024, n_ubatch=512)),
                           ("prompt_sha256", ["b" * 64, "c" * 64])]:
            with self.subTest(key=key):
                variant = copy.deepcopy(lwie)
                variant["workload"][key] = value
                self.assertEqual(matched.compare(stock, variant, plan())["rows"], [])
        self.assertEqual(matched.compare(stock, dict(lwie, runs=lwie["runs"][:2]), plan())["rows"], [])
        del lwie["runs"][0]["requests"][0]["first_ms"]
        self.assertEqual(matched.compare(stock, lwie, plan())["rows"], [])

    def test_bad_model_and_prompt_hashes_capacity_and_swapped_roles_are_refused(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        self.assertEqual(matched.compare(lwie, stock, plan())["rows"], [])
        for key, value in (("model_sha256", "unpinned"), ("prompt_sha256", ["b" * 64]),
                           ("prompt_sha256", ["c" * 64, "invalid"]), ("capacity", -51200),
                           ("capacity", 51200.0), ("reference_schedule", {"schedule": "interleaved"})):
            with self.subTest(key=key, value=value):
                a, b = copy.deepcopy(stock), copy.deepcopy(lwie)
                a["workload"][key] = value
                b["workload"][key] = value
                self.assertEqual(matched.compare(a, b, plan())["rows"], [])

    def test_missing_lane_even_when_identical_excludes_both_reports(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        for engine in [stock, lwie]:
            engine["runs"][0]["output_ids"][1].pop()
        self.assertEqual(matched.compare(stock, lwie, plan())["rows"], [])
        self.assertEqual(matched.history([{"stock": stock, "starting": lwie,
                                             "variants": [], "plan": plan()}]), [])

    def test_equal_but_drifting_outputs_are_unequal_repetitions(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        for engine in [stock, lwie]:
            engine["runs"][1]["output_ids"][1][-1] += 1
        result = matched.compare(stock, lwie, plan())
        self.assertEqual(result["rows"], [])
        self.assertIn("changed across repetitions", result["reasons"][0])

    def test_counts_are_omitted_if_no_performance_metrics_qualify(self):
        stock, lwie = measurement("llama"), measurement("lwie")
        self.assertEqual(matched.compare(stock, lwie, {"repetitions": 3})["rows"], [])

    def test_noisy_values_are_omitted_but_valid_regression_keeps_sign(self):
        stock, lwie = measurement("llama"), measurement("lwie", 2)
        lwie["runs"][0]["requests"][0]["prefill_end_ms"] -= 50
        rows = matched.compare(stock, lwie, plan())["rows"]
        speed = {(r["request"], r["metric"]): r for r in rows}
        self.assertNotIn(("A", "prefill_ms"), speed)
        self.assertEqual(speed["B", "ttft_ms"]["change_pct"], 100)
        self.assertEqual(speed["B", "ttft_ms"]["better"], "lower")

    def test_history_does_not_promote_regressions_and_anchors_cumulative_to_start(self):
        stock, starting = measurement("llama"), measurement("lwie", 2)
        values = [("1", 1.5, "retained"), ("2", 1.75, "regression"), ("3", 1.25, "retained")]
        variants = [dict(experiment=label, date="2026-12-19", result=measurement("lwie", factor),
                         decision=decision) for label, factor, decision in values]
        rows = matched.history([dict(stock=stock, starting=starting, variants=variants, plan=plan())])
        rows = [r for r in rows if r["request"] == "pair" and r["metric"] == "end_to_end_ms"]
        self.assertEqual([r["baseline"] for r in rows], [300, 225, 225])
        self.assertEqual([r["variant"] for r in rows], [225, 262.5, 187.5])
        self.assertEqual([r["cumulative_pct"] for r in rows], [-25, -25, -37.5])

    def test_history_omits_failed_inconclusive_rejected_and_mislabeled_regressions(self):
        stock, starting = measurement("llama"), measurement("lwie", 2)
        variants = [dict(experiment=x, date="2026-12-19", result=measurement("lwie", 1.5), decision=x)
                    for x in ("failed", "inconclusive", "rejected", "unmeasured", "regression")]
        series = [dict(stock=stock, starting=starting, variants=variants, plan=plan())]
        self.assertEqual(matched.history(series), [])

    def test_history_omits_series_with_bad_dates_or_out_of_order_variants(self):
        stock, starting = measurement("llama"), measurement("lwie", 2)
        for dates in [("2026-12-19", "2026-99-99"), ("2026-12-19", "2026-12-18")]:
            with self.subTest(dates=dates):
                variants = [dict(experiment=str(i), date=date, result=measurement("lwie", 1.5 - i * .1),
                                 decision="retained") for i, date in enumerate(dates)]
                series = [dict(stock=stock, starting=starting, variants=variants, plan=plan())]
                self.assertEqual(matched.history(series), [])
        self.assertEqual(matched.history([dict(stock=starting, starting=stock, variants=[], plan=plan())]), [])

    def test_empty_tables_are_absent(self):
        self.assertEqual(matched.render([], []), "")

    def test_report_groups_the_workload_and_keeps_raw_values_out_of_the_caption(self):
        stock, first = measurement("llama"), measurement("lwie", 1.1)
        rows = matched.compare(stock, first, plan())["rows"]
        output = matched.render(rows, [])
        self.assertIn("50,000 + 3", output)
        self.assertIn("51,200", output)
        self.assertIn("100,000 + 6", output)
        self.assertIn("3 repetitions", output)
        self.assertIn("strict ID match", output)
        self.assertIn("plain/greedy", output)
        self.assertIn("↓", output)
        self.assertIn("↑", output)
        self.assertNotIn("input_tokens", output)
        self.assertNotIn("output_tokens", output)
        self.assertNotIn("Chronological progress", output)
        self.assertEqual(output.count("raw/llama"), 1)
        self.assertEqual(output.count("raw/lwie"), 1)
        self.assertIn("input_tokens", {r["metric"] for r in rows})
        self.assertTrue(all(r["repetitions"] == 3 and r["workload"] == WORKLOAD for r in rows))

    def test_history_shows_changes_on_one_line_and_keeps_the_experiment_id(self):
        stock, first = measurement("llama"), measurement("lwie", 2)
        exp = dict(experiment="V03", date="2026-12-19", result=measurement("lwie", 1.5), decision="retained")
        evolution = matched.history([dict(stock=stock, starting=first, variants=[exp], plan=plan())])
        text = matched.render([], evolution)
        self.assertNotIn("LWIE against stock", text)
        self.assertIn("Change | Cumulative | Stock gap", text)
        row = next(line for line in text.splitlines() if "| V03 |" in line and "End-to-end" in line)
        self.assertIn("-25.00% | -25.00% | +50.00%", row)
        self.assertIn("retained", row)

    def test_missing_and_mislabeled_artifacts_do_not_hide_other_valid_comparisons(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            stock, lwie = path / "llama.json", path / "lwie.json"
            stock.write_text(json.dumps(measurement("llama")))
            lwie.write_text(json.dumps(measurement("lwie")))
            manifest = {
                "snapshot": [dict(stock=str(ref), lwie=str(lwie), plan=plan())
                             for ref in (path / "missing.json", lwie, stock)],
                "history": [],
            }
            rows, evolution, audit = matched.report(manifest)
            self.assertTrue(rows)
            self.assertEqual(evolution, [])
            self.assertEqual(len(audit), 2)
