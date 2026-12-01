#!/bin/sh
# Runs a Git hook job from this workspace, which sits below the Git root when
# the monorepo is vendored. Git hands hooks paths that assume the Git root as
# the working directory, so fix them before the job's own Git commands run.
set -eu
# Linked worktrees get GIT_DIR without GIT_WORK_TREE, which would make this
# directory the top level; rediscovering from here finds the same repository.
if [ -n "${GIT_DIR:-}" ] && [ -z "${GIT_WORK_TREE:-}" ]; then
  unset GIT_DIR
fi
# A relative GIT_INDEX_FILE is relative to the Git root.
case "${GIT_INDEX_FILE:-}" in
  '' | /*) ;;
  *)
    GIT_INDEX_FILE="$(pwd)/$(git rev-parse --show-cdup)$GIT_INDEX_FILE"
    export GIT_INDEX_FILE
    ;;
esac
exec "$@"
