"""Compare the token IDs an engine generated with a greedy dump.

Usage: python3 check_ids.py DUMP.json ENGINE.log
The log must hold a line `output_ids=[...]`, as the LWIE console prints. The IDs must equal the dump's
output IDs up to the shorter length. Exit status 0 when they match, 1 when they differ.
"""
import json
import re
import sys


def first_difference(expected, got):
    for index, (a, b) in enumerate(zip(expected, got)):
        if a != b:
            return index
    return None


def main(dump_path, log_path):
    expected = json.load(open(dump_path))["output_ids"]
    match = re.search(r"^output_ids=(\[.*\])$", open(log_path).read(), re.M)
    if not match:
        print("no output_ids line in the log")
        return 1
    got = json.loads(match.group(1))
    where = first_difference(expected, got)
    if where is None:
        print(f"match over {min(len(expected), len(got))} tokens")
        return 0
    print(f"first difference at token {where}: expected {expected[where]}, got {got[where]}")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
