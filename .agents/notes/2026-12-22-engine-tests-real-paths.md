# The engine's tests give out real paths

Two tests of [Mini Coder's engine file](../../engine/e2e/mini-coder.e2e.mjs) failed on macOS every time: they expected a presented file under `h.folder`, `/var/folders/…`, and the engine reported it under `/private/var/folders/…`. macOS's `/var` is a link, and the engine works in the real path of its environment ([`index.mjs`](../../engine/index.mjs)).

[`harness`](../../engine/testing/harness.mjs) now makes its temporary folder and gives out its real path, so `h.folder`, `h.home`, and `h.root` are the paths the engine reports on every system. The fix is there and not in the two assertions because every test that compares paths needs the same thing; eighteen files already resolved `h.folder` themselves, which now changes nothing. No test depended on the unresolved path.
