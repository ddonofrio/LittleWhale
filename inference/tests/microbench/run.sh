#!/bin/sh
# Builds the CPU/GPU sharing microbenchmarks with the Command Line Tools' clang
# and runs the tests named on the command line (default: probe gpu a1 a1b ctl a2 e),
# each under the machine lock, one at a time. Output goes to stdout and to
# .build/lwie/microbench/<test>.log under the worktree root.
#
#   inference/tests/microbench/run.sh [probe|gpu|a1|a1b|ctl|a2|e ...]
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
OUT="$ROOT/.build/lwie/microbench"
LOCK="$ROOT/.build/lwie/machine.lock"
mkdir -p "$OUT"

# Run on AC power with no inference or build process alive other than a
# waiter on the lock; checked inside the lock, just before each test. Process
# names are matched, and full command lines only for the benchmark scripts and
# llama.cpp binaries, since idle shells of other agents name the lwie paths.
QUIET='pmset -g batt | grep -q "AC Power" || { echo "not on AC power" >&2; exit 1; }
busy=$( { pgrep -l "lwie|llama|cargo|rustc|unsloth"; pgrep -fl "benchmark_generation|benchmark_prefill|llama-"; } | grep -v -e lockf -e microbench -e "zsh -c" -e "sh -c" || true)
if [ -n "$busy" ]; then echo "busy, not measuring: $busy" >&2; exit 1; fi'

lockf -k "$LOCK" clang -O2 -fobjc-arc -mcpu=apple-m4 -Wall \
    "$HERE/bench.m" "$HERE/read_neon.S" "$HERE/read_sme.S" "$HERE/wait.S" "$HERE/spin_alu.S" \
    -framework Foundation -framework Metal -o "$OUT/bench"

export LWIE_SPEC_METAL="$ROOT/inference/src/spec_q8.metal"
[ $# -gt 0 ] || set -- probe gpu a1 a1b ctl a2 e
for t in "$@"; do
    echo "== $t ($(date '+%H:%M:%S'))"
    lockf -k "$LOCK" sh -c "$QUIET
exec \"\$0\" \"\$1\"" "$OUT/bench" "$t" | tee "$OUT/$t.log"
done
