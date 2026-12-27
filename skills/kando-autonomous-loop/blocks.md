# Blocks — when the loop delivers

Read this at run start. Deliver as rarely as makes sense: every delivery costs CI minutes and waiting.

## What a block is

A block is **one board plus one Kando release**. Tickets without a release form their own block on each board. A subtask belongs to its story's release.

`next_task` takes `block`: `{}` on the first call of the run, afterwards the running block from the last result you dispatched — `boardKey` (the KEY of its `KEY-N`) and `releaseId` (omit when the result has none), always both from the same result. Kando then serves the running block first. On an older Kando, `next_task` falls back by itself and says `blocks: false`; a block is then just the board, and you keep boards together yourself: call `next_task` for one board at a time, in target order, and move on only when it returns none.

Keep it in the run header: `block TSK / v1.2 (releaseId r-123)`, or `block TSK / no release`. **Lost header:** take a `pending-ship` ticket of the batch and `get_ticket` it (a subtask: get its story), then call `next_task` with `block: { boardKey, release: <its `release`> }` — no `release` field means leave it out.

## When to flush

1. **Block end:** `next_task` returns a ticket of another block (other board or other `releaseId`). Flush first, then that block is the running one.
2. **Run end, for every reason** (with `--wait`: before waiting). Exception: CI not started (`ci-not-started.md`).
3. **Early**, only for these two:
   - **The ticket needs the delivered state of an earlier one** (a published package version, a deployed API). The worker reports `needs-release: <sha> <why>`.
   - **The ticket explicitly demands an immediate release.** The worker reports `pushed: <sha> release-now <why>`: flush after putting it on hold.

Nothing else flushes: not the end of a story, not the size of the batch.

**Mid-container there is no early release; it waits for the container's end.** Mid-container means the batch already holds a subtask of the current ticket's story and that story still has work (`next_task` names the same `storyId`). Note `release due` in the run header and flush when the story ends.

A flush touches **only the repos with batch commits**. What "delivering" means is still the repo's `## Kando loop — delivery` section.

## `needs-release`

The worker has committed what it has, and waits.

- No parked ticket to deliver (batch empty): answer `nothing to release — continue`.
- Mid-container: answer `release waits: container unfinished — continue without it` (if it cannot, it ends as `blocked`).
- Otherwise the unreviewed commits must stay out. Per repo that has some:
  1. **First** `git branch kando-wip/KEY-N HEAD`, then a ticket comment naming `kando-wip/KEY-N`, the repo and the base sha.
  2. `git reset --keep <base-sha>`, then flush.
  3. On green: `git cherry-pick <base-sha>..kando-wip/KEY-N`; the reviewer's base sha becomes `origin/<base>`; SendMessage the worker: `released — continue`. On a conflict leave it in place and tell the worker to resolve it and finish the cherry-pick; drop nothing.
  4. Delete the branch only after the cherry-pick succeeded and the push of step 7 of the worker is done (`git branch -D kando-wip/KEY-N`, right here only).

If the run stops before that, `kando-wip/KEY-N` stays; name it in the summary.
