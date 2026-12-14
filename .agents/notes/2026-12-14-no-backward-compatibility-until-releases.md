# No backward compatibility until releases start

The standing orders said that the version is frozen and that no upgrade guide is written, and left unsaid what that means for the code. A question about what to do with boards saved before a change showed the gap. The maintainer's rule was written down: while the version is frozen, a change keeps nothing compatible with what an earlier state of the code saved or accepted. It has no migration, reads no old format and no absent field, keeps no alias for an old name, and has no test of one; saved data is reset, not converted.

- [`AGENTS.md`](../../AGENTS.md): a standing order after the one that freezes the version.
- [`DEVELOPMENT.md`](../../DEVELOPMENT.md): the same rule under "One change", for whoever makes a change.
