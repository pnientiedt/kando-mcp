# CI not started (waiter exit `4`)

Read this when a waiter exits `4`, and at run start. The provider refused to run CI (quota, spending limit, payment). That is **neither green nor red**: the code was never judged.

## At the flush

**No fixer, no revert, no further release or delivery** — also not for repos of the batch not yet flushed, and no exit flush.

1. Every ticket of the batch keeps `pending-ship`; one whose repos are all merged and green ships normally. Tickets taken out by `red-flush.md` already got their writes and are not part of this.
2. `add_comment` on each, in exactly this shape, with one `repo` line for every repo of that ticket — the next run looks for it:

   ```
   ci-not-started
   run: <run-id>
   repo <name>: merged <every merge sha of this flush, oldest first> | run URL <url>
   repo <name>: green
   repo <name>: not merged
   reason: <the annotation message>
   ```
3. Stop the loop, also with `--wait`: end via `finish.md`, so `kando-suite loop ended --run <run-id> --reason ci-not-started`.
4. Name the next steps in the summary: fix billing or the limit at the provider, then start `/kando-loop` again; it finishes these tickets. Until then the merge is on `<base>`, unverified and possibly undelivered.

## Next run

Before the first `next_task` (and before pruning branches): one `search_tickets(boards: <target boards>, tags: [<pendingShip>])`, then `list_comments` on each hit. The newest `ci-not-started` comment counts.

**Without such a comment** only report the ticket, and change nothing; the same with a later `shipped` or `blocked` comment, or when one of its merges was reverted (`git log origin/<base> --grep "This reverts commit <merge sha>"` finds one). Its branch stays: prune no `kando-loop/*` branch that contains its commits.

Otherwise finish it in the kept branch `kando-loop/<old-run-id>` and its worktree `.kando-loop/<old-run-id>/<repo>` (gone: `git worktree add <that path> kando-loop/<old-run-id>`), with verification commands and `get_board` as at first touch. Never in the main checkout, never on this run's branch.

1. **Each merged repo:** is the same workflow green for the newest merge commit or a successor on `<base>` (`git merge-base --is-ancestor <merge-sha> <that run's sha>`)? If not, start the run again once (`gh run rerun <run-id>`) and arm the waiter after `gh run view <run-id> --json attempt` shows the new attempt. Green → run any delivery step the repo describes that had not run yet.
2. **Then each repo that is not merged:** flush it from the old branch (SKILL.md procedure, delivery included).
3. Close a ticket only when all its repos are on `<base>` and green, as a green flush does (SKILL.md step 3). Then retire the old branch (`retire-branch.md`).

In step 1 or 2:

- **Exit `4`** → post a fresh comment with the new state and stop as above, before you start a new ticket.
- **Exit `1`** → no fixer, no revert: `add_comment` a `blocked` comment naming the red run on each of these tickets, say prominently that `<base>` is red, and stop the loop (reason `red-flush`). A human decides.
