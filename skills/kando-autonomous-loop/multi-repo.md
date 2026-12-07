# Loop over a project with several repos

Read this at run start. A **project** is several repos and several boards, and a board can belong to several repos (a ticket does not say which repo to touch — like a customer project: one board, many repos). The loop runs from one **working folder**.

## Finding the repos

- **The starting folder is itself a repo** (it has a `.git`): everything works as before — one repo, one loop branch, one `<base>`. Nothing in this file applies beyond that.
- **Start folder is a project folder**: the repos are its immediate subfolders with a `.git` (a directory, or the file of a linked worktree). List them once and keep the list in the run header. Every git command you run is `git -C <repo> …`.
- The folder itself needs no `.git`. `kando-mcp init` accepts a project folder.

## Which repo does a ticket touch?

The **worker chooses**, from the ticket's text and the code: one repo, or several. An optional tag `repo:<name>` on the ticket is a hint (the subfolder name) — follow it unless the spec clearly says otherwise. The worker names every touched repo in its hand-back and in the `done` comment. Never ask a human which repo.

## Per touched repo — never shared

On a repo's **first touch** in this run (the worker reports it; you do these before the reviewer's first round):

1. **`<base>`**: resolve it as in SKILL.md (`origin/HEAD`), per repo. Repos differ (`main`, `master`, …).
2. **Loop branch**: cut `kando-loop/<run-id>` there from `origin/<base>` (same `<run-id>` in every repo). The worker commits and pushes to it in each repo it touched. The tree must be clean, as for a single repo.
3. **Verification**: compose the `--watch` / `--probe` commands for this repo (`verify-commands.md`).
4. **Delivery**: read the repo's own `CLAUDE.md` section **`## Kando loop — delivery`** (the one `kando-mcp init` stubs and a human fills in).

Record the first-touch results in the run header (`repo app: base master`, …). Reviewer rounds use one base sha **per repo**: `<repo>=<base-sha>` in the dispatch, and the reviewer runs `git -C <repo> diff <base-sha>..HEAD` per touched repo.

## One flush per repo

A flush is the SKILL.md procedure **run once for each repo that has batch commits**: detached merge on `origin/<base>`, `git push origin HEAD:<base>` (no checkout of `<base>`; the main checkout's local `<base>` is never changed), then **delivery**, then that repo's waiter.

**Delivery** = what the repo's `## Kando loop — delivery` section says, for example:

- "Pushing the base branch deploys" → the flush's push is the deploy; verify the pipeline run of the merge sha.
- "Bump the version, tag, push the tag, npm publish via workflow" → do exactly those steps after the merge (version bump as its own commit on the detached head, `git push origin HEAD:<base>` and the tag) and watch the publish run.
- **No delivery section, or "nothing to deliver"**: merge and verify only — the repo's own test command as the `--watch`.

The loop always delivers; **what that means is the repo's decision**, never yours. Do not invent a release step the repo does not describe.

## A ticket over several repos

A ticket that touched two repos is `shipped` only when **both** flushes were delivered and green — every repo of the ticket. If one repo is green and the other red, the ticket stays `pending-ship`; the red repo follows `red-flush.md`. Write the `shipped` comment once, naming each repo's merge commit.

A batch (container story) flushes the repos it touched together: arm one waiter per repo, and treat the batch as green only when all of them exit `0`.
