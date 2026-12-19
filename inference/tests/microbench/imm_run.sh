#!/bin/sh
# Builds the GPU matrix-operation probe (imm.m, imm.metal) with the Command
# Line Tools' clang and runs it with the arguments given, under the machine
# lock, after checking that the machine is quiet. Output goes to stdout and to
# .build/lwie/microbench/imm-<args>.log under the worktree root.
#
#   inference/tests/microbench/imm_run.sh types | check | bits | sweep R K | time R K [tile_rows simd_groups] | time2 | focus [R K] | fp32 | hand
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
OUT="$ROOT/.build/lwie/microbench"
LOCK="$ROOT/.build/lwie/machine.lock"
mkdir -p "$OUT"

QUIET='pmset -g batt | grep -q "AC Power" || { echo "not on AC power" >&2; exit 1; }
busy=$( { pgrep -l "lwie|llama|cargo|rustc|unsloth"; pgrep -fl "benchmark_generation|benchmark_prefill|llama-"; } | grep -v -e lockf -e microbench -e "zsh -c" -e "sh -c" || true)
if [ -n "$busy" ]; then echo "busy, not measuring: $busy" >&2; exit 1; fi'

lockf -k "$LOCK" clang -O2 -fobjc-arc -Wall "$HERE/imm.m" -framework Foundation -framework Metal -o "$OUT/imm"

export LWIE_IMM_METAL="$HERE/imm.metal"
export LWIE_SPEC_METAL="$ROOT/inference/src/spec_q8.metal"
LOG="$OUT/imm-$(echo "$*" | tr ' ' '-').log"
lockf -k "$LOCK" sh -c "$QUIET
exec \"\$0\" \"\$@\"" "$OUT/imm" "$@" | tee "$LOG"
