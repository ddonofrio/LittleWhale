"""Checks for local prefill benchmark process guards."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import benchmark_prefill as benchmark


class BenchmarkGuardTests(unittest.TestCase):
    def test_comparison_lock_blocks_and_releases(self):
        with tempfile.TemporaryDirectory() as work:
            lock = Path(work) / "comparison.lock"
            probe = (
                "from pathlib import Path; import sys; "
                "from benchmark_prefill import exclusive_run\n"
                "with exclusive_run(Path(sys.argv[1])): print('acquired')"
            )
            argv = [sys.executable, "-B", "-c", probe, str(lock)]
            cwd = Path(benchmark.__file__).parent
            with benchmark.exclusive_run(lock):
                blocked = subprocess.run(argv, cwd=cwd, capture_output=True, text=True, timeout=5)
                self.assertNotEqual(blocked.returncode, 0)
                self.assertIn("Another LWIE prefill comparison", blocked.stderr)
            acquired = subprocess.check_output(argv, cwd=cwd, text=True, timeout=5)
            self.assertEqual(acquired.strip(), "acquired")

    def test_refuses_a_running_custom_executable(self):
        for command in ("/tmp/custom-lwie-build", "/Applications/LWIE tools/fixture comparator"):
            with self.subTest(command=command):
                state = ["Now drawing from 'AC Power'\n", command + "\n"]
                with patch("subprocess.check_output", side_effect=state), patch("subprocess.run") as secondary:
                    with self.assertRaisesRegex(RuntimeError, "Another model"):
                        benchmark.verify_idle({Path(command).name})
                    secondary.assert_not_called()

    def test_allows_idle_mac(self):
        state = ["Now drawing from 'AC Power'\n", "/usr/bin/ps\n"]
        result = subprocess.CompletedProcess([], 1)
        with patch("subprocess.check_output", side_effect=state), patch("subprocess.run", return_value=result):
            benchmark.verify_idle({"fixture-comparator"})


if __name__ == "__main__":
    unittest.main()
