# Greedy generation dumps

**What they check.** That a change to the engine does not change what it generates. Each dump holds a prompt and the 512 tokens that greedy generation produced for it, so an engine can be run on the same prompt IDs and its output compared token by token.

**Files.** Four dumps (`case`, `prompt_ids`, `output_ids`, `prompt_text`, `output_text`) and `check_ids.py`, which compares an engine log with a dump.

| Dump | Prompt IDs | Prompt |
| --- | ---: | --- |
| `quijote-13.json` | 13 | `En un lugar de la mancha, de cuyo nombre no ` |
| `quijote-3000.json` | 4,252 | the whole Don Quixote fixture shared beside this tool |
| `python-trite-upper.json` | 21 | a comment and the header of a function that converts a string to upper case |
| `python-3000.json` | 3,000 | `inference/tests/fixtures/python_decode_3000.py` |

**How they were made.** LWIE's greedy generation, the prompt consumed with `LWIE_PREFILL=serial`, FP16 K/V cache, 512 generated tokens; none reached the end-of-sequence token.

**How to use them.** Run the engine with `--ids` set to the dump's `prompt_ids` and `--max-tokens` up to 512, keep its output, and run `python3 check_ids.py DUMP.json ENGINE.log`.

**What they are not.** They are LWIE's own output, not llama.cpp's. On the 13-ID, 21-ID and 3,000-ID prompts LWIE's first 100 tokens were checked equal to stock llama.cpp b13368's; the 4,252-ID prompt was not compared with llama.cpp token by token. The two Don Quixote outputs turn into repetition part of the way, as the note of the Don Quixote texts says.
