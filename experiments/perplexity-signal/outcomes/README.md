# The outcome of a run

The script that says what became of a run's game: it opens `pong.html` in a headless browser, plays it, and answers the six items of the checklist that the procedure of the investigation fixed (SIGNAL-01 in [LWIE](https://github.com/ddonofrio/lwie)'s journal, `.agents/investigations/signal-01/analysis-procedure.md`). Its lines are the outcomes file that [`whole-runs.mjs`](../analysis/README.md) reads, and they go into the markings that the other looks freeze.

```sh
node check-game.mjs <pong.html> [label] [screenshot.png] --playwright=<folder of playwright-core> --chrome=<Chrome program>
```

It prints one JSON line. When the file is not there: `{"run": label, "file": false}`. Otherwise:

| Field | Item of the checklist | `yes` when |
|---|---|---|
| `loads` | The file loads without a console error | No error of the page or of its console came before the first look; `first_console_error` holds the first one |
| `drawn` | Two paddles and a ball are drawn | A tall shape stands near each side and a small one between them. Two paddles that do not stand one at each side still count, with `notes.paddle_out_of_place` |
| `ball_moves` | The ball moves | It changed place between two looks, once the game was started |
| `paddle_answers` | A paddle answers the player | A paddle that stood still goes up on one key and down on the other (`w` and `s`, or the arrows), or follows the pointer in two of three rounds |
| `miss_scores` | A miss scores | With no input, a number on the page changed within a minute, in two of three plays |
| `play_goes_on` | Play goes on after a point | The ball moved again after that change, in two of three plays |

Each item is `yes`, `no` or `unknown`; `notes` says how each was decided. The game is started the way a person would: the script waits, then tries a button that says start or play, a click on the canvas, the space bar and the enter key, and stops as soon as the ball moves.

## What it cannot see

- It reads the drawing calls of a 2D canvas. A game drawn with page elements, SVG or WebGL gets `unknown` where a shape is needed.
- A game can pass the six items and still be wrong: a paddle in the middle of the field, a ball that sticks to the computer's paddle after some hits, a computer that never returns the ball. The items do not ask for more.
- `unknown` is not `no`. A ball that bounces off the side walls never scores and is never seen to leave the field, so the script cannot decide the last two items.

## The frozen version

`check-game.mjs` is the version that decided every run of the batches of SIGNAL-01, frozen on 1 Jan 2027 before any value of those batches was read. Its SHA-256 is `6465f796123323896108a8f00469acc706d87971ff7ecc16ba3cf353e560a3f7`. It was written while the batches were recorded, to recognise the forms of game that the model wrote: paddles drawn as paths, a cover that takes the first click, a paddle moved by the pointer's sideways movement.

Do not edit the file to decide a new batch with other rules: the outcomes of a batch are comparable only when one version decided them all. A change is a new version, and the report that uses it names its digest.

## Testing

`node --test` in this folder plays two small games written by the test, one that works and one whose paddle ignores the player, and asks for a file that is not there. It needs a browser, so it runs only when both are given, and takes about two minutes:

```sh
PLAYWRIGHT_CORE=<folder of playwright-core> CHROME=<Chrome program> node --test
```

Without them the tests are skipped, and the test of the digest still runs.
