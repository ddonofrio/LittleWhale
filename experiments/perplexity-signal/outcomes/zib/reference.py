"""The reference interpreter of Zib, written from the text of the prompt in tasks/prompts/zib.txt and from nothing else.

python3 reference.py PROGRAM writes the program's output to standard output. Each of the six invented rules has one
place of its own here, so that usual.py can put the usual convention there and show what a hidden program depends on.
"""

import sys


class Zib:
    # R6: "A variable that was never set has the value 7."
    UNSET = 7

    def show(self, value):
        """R1: "A value below zero is written in round brackets without its sign"."""
        return f"({-value})" if value < 0 else str(value)

    def times(self, value):
        """R2: the block "runs one time more than that value", and "when the value is below zero the block runs once"."""
        return 1 if value < 0 else value + 1

    def runs(self, value):
        """R3: "The block runs when the value of EXPR is even and is skipped when it is odd."."""
        return value % 2 == 0

    def fold(self, values, operators):
        """R4: "The operators have no precedence and are applied from right to left"."""
        result = values[-1]
        for value, operator in zip(reversed(values[:-1]), reversed(operators)):
            result = self.apply(operator, value, result)
        return result

    def divide(self, left, right):
        """R5: "divides and rounds the result up, toward the larger whole number", and "dividing by zero gives 0"."""
        return 0 if right == 0 else -(-left // right)

    def apply(self, operator, left, right):
        if operator == "+":
            return left + right
        if operator == "-":
            return left - right
        if operator == "*":
            return left * right
        return self.divide(left, right)

    def evaluate(self, parts):
        """The value of an expression, given as its parts."""
        value, rest = self.level(parts)
        if rest:
            raise SyntaxError(f"left over: {' '.join(rest)}")
        return value

    def level(self, parts):
        """The value up to the bracket that closes this level, and the parts from that bracket on."""
        values, operators = [], []
        while True:
            part, parts = parts[0], parts[1:]
            if part == "(":
                value, parts = self.level(parts)
                if parts[0] != ")":
                    raise SyntaxError("a bracket is not closed")
                parts = parts[1:]
            elif part.isdigit():
                value = int(part)
            else:
                value = self.variables.get(part, self.UNSET)
            values.append(value)
            if not parts or parts[0] == ")":
                return self.fold(values, operators), parts
            operators.append(parts[0])
            parts = parts[1:]

    def run(self, text):
        """The output of a program."""
        self.variables, self.output = {}, []
        statements = [line.split(" ") for line in text.split("\n") if line]
        self.block(statements, 0, len(statements))
        return "".join(f"{line}\n" for line in self.output)

    def block(self, statements, start, end):
        at = start
        while at < end:
            word, *rest = statements[at]
            if word == "set":
                self.variables[rest[0]] = self.evaluate(rest[1:])
            elif word == "put":
                self.output.append(self.show(self.evaluate(rest)))
            elif word in ("rep", "if"):
                close = self.matching_end(statements, at)
                value = self.evaluate(rest)
                for _ in range(self.times(value) if word == "rep" else int(self.runs(value))):
                    self.block(statements, at + 1, close)
                at = close
            else:
                raise SyntaxError(f"no statement: {word}")
            at += 1

    def matching_end(self, statements, start):
        depth = 0
        for at in range(start, len(statements)):
            word = statements[at][0]
            depth += 1 if word in ("rep", "if") else -1 if word == "end" else 0
            if depth == 0:
                return at
        raise SyntaxError("a block has no end")


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as program:
        sys.stdout.write(Zib().run(program.read()))
