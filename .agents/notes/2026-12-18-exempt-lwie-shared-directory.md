# Leave the LWIE shared directory out of the README tree check

The [README tree check](../../engine/scripts/readme-tree.test.mjs) now leaves `inference/share/` out of its two rules: a README there need not be linked from the README above it, and a `DEVELOPMENT.md` there need not be linked from a README beside it. It fails if the directory's own README is gone, so that the exemption does not outlive it. [DEVELOPMENT.md](../../DEVELOPMENT.md#how-the-repository-is-documented) says so.

The reason is the [LWIE contest](../../inference/share/game-manual.md): its two branches keep that directory identical, and neither side may write on the other's branch outside it. A README inside it could not be linked from `inference/README.md` on the other branch, and a tool shared there may bring a README of its own. The directory's short note was renamed from `ABOUT.md` to `README.md`. The link check still covers every file in the directory.
