"""What the hidden programs depend on, for the tests: python3 usual.py PROGRAM...

Runs each program with invented rules replaced by the usual convention, and prints one JSON object: for each program,
its output with every rule kept (`reference`), with one rule replaced (`without`, by rule), and with every other rule
replaced (`alone`, by rule, and `none` for no invented rule at all). Division has two usual conventions, so what
depends on it is a list with both: rounding toward zero and rounding down.
"""

import json
import sys

from reference import Zib

RULES = ("R1", "R2", "R3", "R4", "R5", "R6")


def variant(usual, rounds_down):
    """Zib with the rules in `usual` replaced."""

    class Variant(Zib):
        UNSET = 0 if "R6" in usual else Zib.UNSET

        def show(self, value):
            return str(value) if "R1" in usual else super().show(value)

        def times(self, value):
            return max(value, 0) if "R2" in usual else super().times(value)

        def runs(self, value):
            return value != 0 if "R3" in usual else super().runs(value)

        def fold(self, values, operators):
            if "R4" not in usual:
                return super().fold(values, operators)
            values, signs = list(values), list(operators)
            for strong in ("*/", "+-"):
                at = 0
                while at < len(signs):
                    if signs[at] in strong:
                        values[at : at + 2] = [self.apply(signs.pop(at), values[at], values[at + 1])]
                    else:
                        at += 1
            return values[0]

        def divide(self, left, right):
            if "R5" not in usual:
                return super().divide(left, right)
            down = left // right
            return down if rounds_down or down * right == left or down >= 0 else down + 1

    return Variant()


def output(text, usual):
    """The outputs under both usual divisions; None when the program stops with an error, as a division by zero does."""
    results = []
    for rounds_down in (False, True):
        try:
            results.append(variant(usual, rounds_down).run(text))
        except ZeroDivisionError:
            results.append(None)
    return results


found = {}
for path in sys.argv[1:]:
    with open(path, encoding="utf-8") as program:
        text = program.read()
    every = set(RULES)
    found[path] = {
        "reference": Zib().run(text),
        "without": {rule: output(text, {rule}) for rule in RULES},
        "alone": {**{rule: output(text, every - {rule}) for rule in RULES}, "none": output(text, every)},
    }
print(json.dumps(found))
