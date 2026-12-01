# Retiring the loop branch

Read this as the last act of the run, after the exit flush went green and the final re-check came back empty, before the final summary. The branch is retired once, at the end — not after each flush.

1. `git checkout <base> && git pull --ff-only` (you cannot delete the branch you stand on).
2. `git branch -d kando-loop/<run-id>` — **`-d`, never `-D`.** If it refuses, believe it: something is unshipped. Report the branch as kept and say what is on it.
3. `git push origin --delete kando-loop/<run-id>`. A "remote ref does not exist" error is fine (no worker ever pushed); nothing else is.

**Keep the branch — and say so — whenever:**

- a red flush exhausted its fixers and reverted (the branch holds the only copy);
- any ticket is still `pending-ship`;
- `git branch -d` refused for a reason you have not fully explained.
