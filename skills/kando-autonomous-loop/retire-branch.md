# Retiring the loop branch

Read this as the last act of the run, after the exit flush went green and the final re-check came back empty, before the final summary. The branch is retired once, at the end — not after each flush.

1. `git fetch origin && git checkout --detach origin/<base>` (you cannot delete the branch you stand on, and you never check out `<base>` itself). Do this **in every touched repo**.
2. **Check it is merged:** `git branch --merged origin/<base> --list kando-loop/<run-id>` must name it. If it does not, something is unshipped: keep the branch (here and on `origin`) and say what is on it.
3. `git push origin --delete kando-loop/<run-id>` (a "remote ref does not exist" error is fine — no worker ever pushed; nothing else is), **then** `git branch -d kando-loop/<run-id>` — **`-d`, never `-D`.** Delete the remote first: after the fast-forward the local branch is ahead of its upstream, and `-d` would otherwise refuse a fully merged branch. If it still refuses, believe it and report the branch as kept.

**Keep the branch — and say so — whenever:**

- a red flush exhausted its fixers and reverted (the branch holds the only copy);
- any ticket is still `pending-ship`;
- `git branch -d` refused for a reason you have not fully explained.
