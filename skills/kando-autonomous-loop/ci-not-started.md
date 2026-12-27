# CI not started (waiter exit `4`)

Read this when a waiter exits `4`, and at run start. The provider refused to run CI (quota, spending limit, payment). That is **neither green nor red**: the code was never judged.

## At the flush

**No fixer, no revert, no further release or delivery** — also not for repos of the batch not yet flushed, and no exit flush.

1. Every ticket of the batch keeps `pending-ship`. (A ticket whose repos are all green ships normally.)
2. `add_comment` on each, in exactly this shape, one block per affected repo — the next run looks for it:

   ```
   ci-not-started
   repo: <repo>
   merge commit: <merge sha>
   run URL: <url>
   reason: <the annotation message>
   ```

3. Stop the loop, also with `--wait`: end via `finish.md`, so `kando-suite loop ended --run <run-id> --reason ci-not-started`.
4. Name the next steps in the summary: fix billing or the limit at the provider, then start `/kando-loop` again; it finishes these tickets. Until then the merge is on `<base>`, unverified and possibly undelivered.

## Next run

Before the first `next_task` (and before pruning branches): one `search_tickets(boards: <target boards>, tags: [<pendingShip>])`, then `list_comments` on each hit. Compose that repo's verification commands and `get_board` its board as at first touch.

**With a `ci-not-started` comment** (and no later `shipped`), per repo named in it:

- **The same workflow is green for the merge commit or a successor on `<base>`** (`git merge-base --is-ancestor <merge-sha> <that run's sha>`) → run any delivery step the repo describes that had not run yet, then close the tickets as a green flush does (SKILL.md step 3).
- **Otherwise** start the run again once (`gh run rerun <run-id>`), and arm the waiter after `gh run view <run-id> --json attempt` shows the new attempt. Green → close as above. Exit `1` → `red-flush.md`. Exit `4` again → stop as above, before you start a new ticket; no second comment is needed.

**Without such a comment**, only report the `pending-ship` tickets in the summary. Do not work them, and their branch stays: prune no `kando-loop/*` branch that contains their commits.
