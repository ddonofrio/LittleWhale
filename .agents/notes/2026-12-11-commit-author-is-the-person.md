# Made the person who asks the commit's author

Changed the [commit attribution instructions](../../AGENTS.md#commit-attribution): a commit is authored by the person who asked for the change, and each agent that worked on it adds its `Co-authored-by` trailer. When the repository has no Git identity configured, the agent takes the person's name and email from their earlier commits. An agent's own Git author is kept only for commits no person asked for.

The previous rule made the agent the author of any commit it made, which did not match how the history was written: the maintainer's commits carry the agent as co-author.
