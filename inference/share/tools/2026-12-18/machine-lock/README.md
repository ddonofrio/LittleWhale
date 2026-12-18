# One heavy job at a time, and build output out of the file listing

Two practices of one line each.

**A lock for the machine.** When a coordinator hands work to several helpers, their builds and benchmarks must not overlap, or the timings are worthless. Run every heavy command through `lockf(1)`, which macOS ships, on one agreed file:

```sh
lockf -k .build/machine.lock cargo build --release --manifest-path inference/Cargo.toml
```

A second command waits until the first one ends. A campaign of many runs should take the lock for each run, not once for the whole campaign, or everything else waits behind it for its whole length.

**Ignore the engine's build output.** If `cargo` builds into `inference/target/` and that folder is not ignored, the repository's documentation link check fails with `spawnSync git ENOBUFS`, because the check lists every untracked file. One line in `.gitignore` fixes it:

```
/inference/target/
```
