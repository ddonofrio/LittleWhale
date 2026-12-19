"""Case definitions and model-free logic of the two-request, 50,000-token test suite.

Everything here is pure: the contexts, the requests, the cases and the sampling settings; the
choice of source files, the cut that makes a prompt exactly N IDs long, the choice of the function
the `edit` request names, the rates over the first K tokens, loop detection and log parsing. The
engine-facing code is in runner.py; the unit tests are in test_suite.py.
"""
import ast
import re
import statistics

PYTHON_LIB = "/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/3.9/lib/python3.9"
GUTENBERG_URL = "https://www.gutenberg.org/cache/epub/2000/pg2000.txt"
GUTENBERG_SHA256 = "8a3738c61aa507f2319fad526a886c2de74c17c7ba1d64726c53d3591fa62321"

SCALES = {"full": 50_000, "small": 2_000}
N_PREDICT = 1024
WINDOWS = (128, 512, 1024)
EOS_IDS = (248046, 248044)  # <|im_end|>, <|endoftext|>

CONTEXTS = {
    "code-a": dict(kind="code", start="first"),
    "code-b": dict(kind="code", start="middle"),
    "prose-a": dict(kind="prose", marker="Capítulo primero. Que trata de la condición"),
    "prose-b": dict(kind="prose", marker="Capítulo Primero. De lo que el cura y el barbero"),
}

WRITE_FILE_TOOL = {
    "name": "write_file",
    "description": "Create or overwrite a file with the given content.",
    "parameters": {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Path of the file to write."},
            "content": {"type": "string", "description": "The whole content of the file."},
        },
        "required": ["path", "content"],
    },
}

REQUESTS = {
    "new": dict(tools=True, text=(
        "Write a complete, original arcade platform game as one self-contained HTML file named `game.html`. "
        "Use a single <canvas> and plain JavaScript, with no external files or libraries. The player moves "
        "with the arrow keys, jumps with the space bar and climbs ladders between sloping platforms, while "
        "obstacles roll down the platforms towards the player and must be jumped over or avoided. Include a "
        "score, lives, and several levels that get harder. Write all of the code yourself; do not reuse the "
        "code above. Create the file by calling the write_file tool with the whole content of the file.")),
    "edit": dict(tools=True, text=None),  # worded per prompt by edit_request()
    "summary": dict(tools=False, text=(
        "Escribe en español un resumen detallado del texto anterior: quiénes son los personajes, qué "
        "episodios ocurren y en qué orden, y cómo termina cada uno.")),
    "summary-chapters": dict(tools=False, text=(
        "Cuenta en español, capítulo por capítulo, lo que sucede en el texto anterior: para cada capítulo, "
        "su número, su título y un párrafo con lo que ocurre en él.")),
    "license": dict(tools=True, text=(
        "Write the GNU General Public License, version 3, into a file named `LICENSE.md`, in Markdown, in "
        "English. Create the file by calling the write_file tool with the whole content of the file.")),
}

# Each case is a pair of requests that run at the same time, in the order they are run.
CASES = {
    "coding-new": [("code-a", "new"), ("code-b", "new")],
    "prose": [("prose-a", "summary"), ("prose-b", "summary")],
    "trite": [("code-a", "license"), ("code-b", "license")],
    "coding": [("code-a", "new"), ("code-b", "edit")],
}

SETTINGS = {
    "greedy": dict(name="greedy"),
    # Qwen3.5-9B model card, thinking mode, precise coding; OmniCoder-9B's card gives the same values.
    "recommended": dict(name="recommended", temperature=0.6, top_p=0.95, top_k=20, min_p=0.0,
                        presence_penalty=0.0, repetition_penalty=1.0, seed=20261219),
}


def prompt_name(context, request):
    return f"{context}--{request}"


# ------------------------------------------------------------------------------------------ sources

def code_files(names, start):
    """Top-level .py file names in sorted order, from the start or from the middle of the list."""
    ordered = sorted(n for n in names if n.endswith(".py"))
    return ordered[len(ordered) // 2:] if start == "middle" else ordered


def code_context(files):
    """files: (name, source) pairs -> the context text, each file introduced by a line with its name."""
    return "".join(f"# File: {name}\n{source.rstrip()}\n\n" for name, source in files)


def prose_context(text, marker):
    """The novel from the chapter heading `marker` on, with Unix line ends."""
    text = text.replace("\r\n", "\n")
    start = text.index(marker)
    end = text.find("*** END OF THE PROJECT GUTENBERG EBOOK")
    return text[start:end if end > 0 else None]


# ---------------------------------------------------------------------------------------------- cut

def cut_to_length(total_of, n_ctx_ids, target, window=64):
    """Largest number N of context IDs for which total_of(N) == target.

    total_of(N) is the length of the whole prompt built from the first N context IDs. It grows
    almost one for one with N, but not exactly where the request joins the context, so the search
    moves to the right neighbourhood and then scans it. total_of returns a negative number for a cut
    that cannot be used. Raises ValueError when no N fits.
    """
    n = min(n_ctx_ids, target)
    for _ in range(20):
        total = total_of(n)
        if total < 0:  # this cut is unusable (it splits a character): step past it
            n = max(0, n - 1)
            continue
        if total == target:
            break
        n = max(0, min(n_ctx_ids, n + (target - total)))
    best = None
    for candidate in range(min(n_ctx_ids, n + window), max(-1, n - window), -1):
        if total_of(candidate) == target:
            best = candidate
            break
    if best is None:
        raise ValueError(f"no cut gives {target} IDs near {n}")
    return best


# --------------------------------------------------------------------------------------------- edit

def edit_candidates(files, min_lines):
    """Functions of at least min_lines lines with a parameter used at least three times in the body.

    files: (name, source, offset) with offset the character position of the source in the context.
    Yields dicts with file, qualname, first_line, param, lines, offset (start of the def in the context).
    """
    for name, source, offset in files:
        try:
            tree = ast.parse(source)
        except SyntaxError:
            continue
        line_starts = [0]
        for line in source.splitlines(keepends=True):
            line_starts.append(line_starts[-1] + len(line))
        stack = [(tree, "")]
        while stack:
            node, prefix = stack.pop(0)
            for child in ast.iter_child_nodes(node):
                if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    qual = f"{prefix}{child.name}"
                    if isinstance(child, ast.ClassDef):
                        stack.append((child, qual + "."))
                        continue
                    stack.append((child, qual + "."))
                    lines = child.end_lineno - child.lineno + 1
                    if lines < min_lines:
                        continue
                    params = [a.arg for a in child.args.posonlyargs + child.args.args + child.args.kwonlyargs]
                    uses = {}
                    for sub in ast.walk(child):
                        if isinstance(sub, ast.Name):
                            uses[sub.id] = uses.get(sub.id, 0) + 1
                    for param in params:
                        if param in ("self", "cls") or uses.get(param, 0) < 3:
                            continue
                        first = source.splitlines()[child.lineno - 1]
                        yield dict(file=name, qualname=qual, name=child.name, first_line=first.strip(),
                                   param=param, lines=lines, offset=offset + line_starts[child.lineno - 1],
                                   end_offset=offset + line_starts[child.end_lineno])
                        break


def pick_edit(files, context_chars, min_lines=60):
    """The candidate nearest the middle of the context, among those that end before 60% of it."""
    found = [c for c in edit_candidates(files, min_lines) if c["end_offset"] <= 0.6 * context_chars]
    if not found:
        raise ValueError("no function fits the edit request")
    middle = context_chars / 2
    return min(found, key=lambda c: (abs(c["offset"] - middle), c["offset"]))


def edit_request(choice):
    new = f"{choice['param']}_param"
    stem = choice["file"].removesuffix(".py")
    return (f"In the file `{choice['file']}` above, the function `{choice['qualname']}` (its definition starts "
            f"with the line `{choice['first_line']}`) has a parameter named `{choice['param']}`. Rename that "
            f"parameter to `{new}` everywhere in the function, and change nothing else. Write the whole "
            f"function, from its `def` line to its last line, with that one change, to a file named "
            f"`{stem}_{choice['name']}.py` by calling the write_file tool.")


# -------------------------------------------------------------------------------------------- rates

def window_rates(step_ms, n_seqs, windows=WINDOWS):
    """Rates over the first K tokens of each request, after its first token.

    step_ms[j] is the wall time, from the moment the first tokens were known, until token j + 1 of
    every live request was sampled. So the first K tokens take step_ms[K - 2] for K - 1 tokens each.
    """
    out = {}
    for k in windows:
        if k < 2 or len(step_ms) < k - 1:
            continue
        seconds = step_ms[k - 2] / 1000
        out[str(k)] = dict(per_request_tok_s=(k - 1) / seconds, aggregate_tok_s=n_seqs * (k - 1) / seconds,
                           ms=step_ms[k - 2])
    return out


def spread(values):
    return dict(median=statistics.median(values), min=min(values), max=max(values), n=len(values))


# --------------------------------------------------------------------------------------------- loops

def first_loop(ids, max_period=256, min_repeats=3, min_span=48):
    """Earliest index from which the output repeats one block to its end, as (start, period), or None.

    A loop is a suffix in which ids[j] == ids[j + period] throughout, spanning at least min_repeats
    periods and min_span tokens.
    """
    n = len(ids)
    best = None
    for period in range(1, min(max_period, n // min_repeats) + 1):
        j = n - period - 1
        while j >= 0 and ids[j] == ids[j + period]:
            j -= 1
        start = j + 1
        span = n - start
        if span >= min_repeats * period and span >= min_span:
            if best is None or start < best[0]:
                best = (start, period)
    return best


def first_difference(a, b):
    """Index of the first token where two outputs differ, or None when they are the same."""
    diff = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), None)
    return diff if diff is not None or len(a) == len(b) else min(len(a), len(b))


def first_eos(ids):
    return next((i for i, t in enumerate(ids) if t in EOS_IDS), None)


def tool_content(text):
    """The `content` parameter of the first write_file call in an output, closed or not, else None."""
    m = re.search(r"<parameter=content>\n?(.*?)(?:\n?</parameter>|$)", text, re.S)
    return m[1] if m else None


def follow_reference(produced, reference):
    """How closely a produced text follows a reference text, compared word by word.

    Returns the number of words produced, how many words from the start agree with the reference
    before the first difference, and the fraction of the produced words that match the reference
    in order (difflib), so that one changed word does not hide a long faithful copy after it.
    """
    import difflib
    a, b = produced.split(), reference.split()
    prefix = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    matcher = difflib.SequenceMatcher(None, a, b[:len(a) + 200], autojunk=False)
    matched = sum(block.size for block in matcher.get_matching_blocks())
    return dict(words=len(a), prefix_words=prefix, matched_fraction=matched / len(a) if a else 0.0,
                first_difference=" ".join(a[prefix:prefix + 8]) if prefix < len(a) else None)


# ----------------------------------------------------------------------------------------------- logs

def memory_from_log(log):
    """MiB the engine reports for model weights, K/V cache, recurrent state and compute buffers."""
    def total(pattern):
        return sum(float(m) for m in re.findall(pattern, log))
    return dict(
        model_mib=total(r"model buffer size =\s*([\d.]+) MiB"),
        kv_mib=total(r"KV buffer size =\s*([\d.]+) MiB"),
        recurrent_mib=total(r"RS buffer size =\s*([\d.]+) MiB"),
        compute_mib=total(r"compute buffer size =\s*([\d.]+) MiB"),
        output_mib=total(r"output buffer size =\s*([\d.]+) MiB"),
    )


def context_lines(log):
    keys = ("n_ctx", "n_ctx_seq", "n_batch", "n_ubatch", "flash_attn", "kv_unified", "n_seq_max", "type_k", "type_v")
    found = {}
    for key in keys:
        m = re.search(rf"llama_context:\s+{key}\s+=\s+(\S+)", log)
        if m:
            found[key] = m[1]
    m = re.search(r"llama_kv_cache: size = .*?K \((\w+)\).*?V \((\w+)\)", log)
    if m:
        found["k_type"], found["v_type"] = m[1], m[2]
    return found
