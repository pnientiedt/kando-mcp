---
name: kando-autonomous-loop
description: Use when asked to autonomously work one or more Kando targets — boards, stories, or subtasks — to completion, e.g. via /kando-loop. Runs a coordinator loop that dispatches one worker subagent per ticket until nothing workable remains.
---

# Kando autonomous work loop

Work one or more Kando **targets** (board keys and/or `KEY-N` stories/subtasks) autonomously: a **coordinator loop** dispatches a **fresh worker subagent per ticket**, gates each ticket behind TDD and an **independent review**, and continues until nothing workable remains — across every target given, in order. Running `/kando-loop` authorizes spawning worker + reviewer subagents for this task.

**Work is ticket-at-a-time; shipping is batch-at-a-time.** Tickets accumulate on one `kando-loop/<run-id>` branch; the coordinator merges to the **base branch** and runs the repo's full verification once per **batch** — normally a completed story. See "Batching and the flush".

**`<base>` means the branch you resolved at run start — never assume `main`.**

**REQUIRED BACKGROUND:** the record-then-code gate and TDD contract live in `agents/kando-worker.md`; the worker loads only the `test-driven-development` skill.


## Coordinator loop

You may be given **one OR MORE targets** (space-separated `TSK-1 TSK-2`, board keys and/or `KEY-N` stories/subtasks). Process them **in order**. Keep your context lean — you never implement or review. **Safety counters are cumulative across the whole run.**

**Before the first ticket, compose the verification commands — once per run.** Read `verify-commands.md` and follow it. Result: a `--watch` command (blocks, exits 0 green / 1 red) and/or a `--probe` command (queries, exits 0 / 1 / 2 pending). A local test suite is a watch, never a probe. They are armed once per FLUSH, not per ticket.

**Resolve `<base>` — once per run.**

```
git symbolic-ref --short refs/remotes/origin/HEAD    # → origin/master → base is master
```

If that fails, run `git remote set-head origin -a` and retry. Only if that fails too (no `origin`) use `git rev-parse --abbrev-ref HEAD`. **Never fall back to a hardcoded `main`.**

**Then cut the run's loop branch.** Every ticket lands there; only you touch `<base>`.

- A **dirty working tree is a hard stop.** Refuse to start rather than sweep uncommitted work into a batch you will ship. When the only dirt is the files `kando-mcp init` installs (`.claude/agents`, `commands`, `hooks`, `skills`, `.claude/kando.json`, `.mcp.json`, `.gitignore`, `CLAUDE.md`), say exactly that in the stop message and tell the user to commit them (e.g. `chore: kando-mcp installieren`) and re-run — still stop, never commit them yourself.
- `git checkout <base> && git pull --ff-only`.
- **Prune leftovers *before* cutting the branch.** Still on `<base>`: `git branch --merged <base> --list 'kando-loop/*'` and delete every one it names, locally and on `origin`. Never delete the current branch or this run's own `<run-id>` branch (a fresh branch counts as merged, hence the order). A `kando-loop/*` branch that is **not** fully merged is somebody's unshipped work: leave it and say so in your summary.
- Then `git checkout -b kando-loop/<run-id>`, `<run-id>` a `YYYYMMDD-HHMMSS` timestamp.
- **One branch serves the whole run**, across all boards. After each green flush it is fast-forwarded to `<base>`. At the end it is deleted — read `retire-branch.md` then.

**On each board's first ticket, call `get_board` once** with **`fields: ["board"]`** and cache the in-progress column and the last column **per board**. `assignee: "me"` resolves to the bot, so no userSub is needed.

Restate the cache as a compact run header at the top of **every** turn:

```
base master | branch kando-loop/20260727-153000 | batch TSK-11, TSK-12
board TSK → in-progress "In Progress", last "Done"
```

If the header is missing when you resume, rebuild it: `get_board` for the board, `git branch --list 'kando-loop/*'`, the `origin/HEAD` lookup for `<base>`, and the **`pending-ship` tickets on the board** for the batch (the hold is a tag precisely so it survives).

**For each `target` in the list, in order, repeat until it is exhausted:**

1. Call `next_task(target)` — **unless step 7 already did**, in which case use the result it hands you. If it returns `{ "none": true }`, an empty result is NOT automatically "nothing left" — distinguish **exhausted** from **stalled** before moving on:

   - **One `search_tickets` call on this target's board** (add `parent: target` for a story; whole board for a board key). One call per target, never per ticket.
   - **Discard** container stories, tickets in the **last column**, and tickets tagged **`pending-ship`** (this run's own parked work).
   - **Name a reason for each ticket left**, first that applies: `blocked` (with its `blockedBy`), assigned to someone other than the bot, `snoozed`, or tagged `human-needed`.
   - **Empty list** → **exhausted**: go to the next target (after the last: **flush, then the final re-check** below; only if that comes back empty retire the branch and stop).
   - **Non-empty list** → **stalled**: record tickets and reasons for the final summary; same control flow as exhausted. **Never retry a stalled target.**

   This adds no new `next_task` call: it reuses the empty result in hand. `next_task` skips tickets whose `blockedBy` is unresolved; that is normal — the blocker is often a ticket this loop is about to finish and tag `pending-ship`. Never clear someone's `blockedBy` to unstick a target.
2. Enforce safety BEFORE dispatching (cumulative across all targets):
   - If `done + human-needed ≥ 25` → **flush, then stop (max-tasks)**.
   - If the last **3** results in a row were `human-needed` → **flush, then stop (circuit breaker)**.
3. Record the ticket's **base sha** (`git rev-parse HEAD`, on the loop branch) — the reviewer's diff range for every round. Then dispatch ONE worker (Agent tool, **`subagent_type: kando-worker`**, **`model: sonnet`**, **`run_in_background: false`** where available — see "No silent waits") with the one-line **worker dispatch** below, substituting the board key and cached columns. It works TDD-first, commits **locally (no push)**, and reports `ready-for-review` (or `blocked`).
4. **Independent review inner loop** (max **3** rounds) — while the worker reports `ready-for-review`:
   a. Dispatch a **fresh, independent reviewer subagent** (Agent tool, **`subagent_type: kando-reviewer`**, **`model: sonnet`**, **`run_in_background: false`** where available) with the one-line **reviewer dispatch** below (ticket **key**, **diff range** `<base-sha>..HEAD`, round). **Never run `git diff` yourself or paste a diff or the ticket body into the prompt** — the reviewer reads both itself. Every round uses the SAME base sha; from pass 2 also `prev-sha` (delta review).
   b. **No blocking findings** → SendMessage the worker: `review passed — push the branch`. Go to step 5.
   c. **Blocking findings** → SendMessage the worker the findings. It fixes, recommits, and reports `ready-for-review` again. `round++`.
   d. If `round > 3` and still blocking → SendMessage the worker: `block it: <findings>`. It tags `human-needed` + writes a Blocked note; treat the result as `blocked`.
   - Advisory findings never block; the worker may apply low-risk ones.
5. **When the worker reports `pushed`** (its commit is on `kando-loop/<run-id>`), put the ticket into the **hold state** (no pipeline wait here):
   - `ensure_tag <board> pending-ship`, then `update_ticket KEY-N` to apply it, **keeping every tag the ticket already has**. Leave it in the in-progress column: it is not Done until it ships.
   - Add `KEY-N` to this run's **batch list** and restate that list in your run header.
   - The **tag**, not the list, is the durable record: `next_task` skips `pending-ship` tickets.
6. Read the worker's final report and **verify** it via `get_ticket`:
   - `pushed` → the ticket MUST carry `claude` + `pending-ship`, sit in the in-progress column, and carry a `plan` comment and a `done` comment (`get_ticket` inlines them). It is **not** Done — you set that at the flush.
   - `blocked` → the ticket MUST carry `claude` + `human-needed`. Count it toward the circuit breaker.
7. **Decide whether to flush**, then loop back to step 1 for the **same target**. Call `next_task(target)` here and carry its result into step 1 — one call, used for both.

   **Container stories are a hard rule. Everything else is judgement.**

   **Hard rule — a container story ships WHOLE.** It applies when the ticket you just finished was a **subtask**:
   - next task's `storyId` is the **same** → **never flush**.
   - next task's `storyId` **differs**, or it returned `{ "none": true }` → the container is complete → **flush**.

   **Judgement — is this a meaningful package?** Everywhere else, and in particular when you have just finished a **standalone story**, ask: *has enough accumulated that a person would deliberately deploy it?*
   - a substantial fix, a self-contained feature, related fixes → **yes, flush.**
   - a chore, flaky-test fix, docs/config tweak, one-liner → **no.** It rides along with the next batch.

   **Never let a bare `storyId` comparison stand in for that judgement:** a standalone story reports `undefined`, which is the absence of a story, not a boundary. A run of only standalone stories is judgement all the way, plus the exit flush.


### Final re-check — before you stop for good

Every "nothing left" verdict was formed from a carried result, and a flush can take many minutes while humans keep changing the board. **A run that ends on a cached result strands work.** When every target is exhausted or stalled and the exit flush is done (or skipped as empty), before retiring the branch:

1. **Call `next_task(target)` again, fresh, for every target in the run**, in order, ignoring every result you hold.
2. **Any target returns a task** → the run is **not** over. Go back to step 1 for that target with that result (safety limits in step 2 still apply, cumulatively), and work on as normal. Do not retire the branch in between; you come back here when targets run dry.
3. **Every target returns `{ "none": true }`** → repeat step 1's stalled/exhausted classification for each target with a **fresh** `search_tickets` call, and let *that* — not the earlier one — feed the "left unworked" lines of the summary. Then retire the branch (`retire-branch.md`) and stop.

This applies to the **exhausted/stalled** stop only; max-tasks, the circuit breaker and a red flush flush (where applicable) and stop without a re-check.

Final summary: cumulative counts of done / human-needed / skipped, the stop reason, and — if a limit tripped mid-run — which target it stopped on. Also report the **loop branch name and whether it was deleted** (and if it was kept, why), the **batches shipped** (merge sha per batch), and any tickets left `pending-ship`. **For every target that ended `stalled` rather than `exhausted`, add a "left unworked" line**: the count, and per ticket its reason (`blocked`, assigned to a human, `snoozed`, `human-needed`). A run that stalls on a target never simply reports success.

## Batching and the flush

A **flush** is the only thing that ships: merge the loop branch into `<base>`, push, deploy, and run the repo's full verification once for the whole batch. **You** do this — never a worker. Triggers:

- **a container story completes** (step 7) — hard rule;
- **your judgement that the accumulation is a meaningful package** (after a standalone story);
- **the run is about to exit** for any reason — nothing is left silently unshipped (except after a red flush that already reverted).

**The loop BLOCKS on a flush.** No ticket starts until the verdict lands. **An empty batch is not a flush** — skip it; build no empty merge commit.

### The procedure

1. **Merge and push.** `git checkout <base> && git pull --ff-only`, then `git merge --no-ff kando-loop/<run-id>` with a message naming **every ticket in the batch**, then `git push origin <base>`. Record the **merge sha**.
2. **Arm the waiter against the merge sha** and **end your turn**: `Monitor` with `persistent: true`, command `node .claude/hooks/kando-verify-wait.mjs` with the `--watch '<cmd>'` / `--probe '<cmd>'` you composed (substituting the merge sha and, for `gh run watch`, the run id). Each heartbeat re-invokes you; while `pending`, do nothing but stay visible — no deadline, by design.
3. **Waiter exits `0` (green) — the batch has shipped.** For **each** ticket in the batch, you do the board writes: `update_ticket` to **remove `pending-ship`** (keep `claude` and the rest); `move_ticket` to the **last column**; `add_comment` opening with `shipped`, with the `<base>` commit URL and the pipeline run URL. Then `git checkout kando-loop/<run-id> && git merge --ff-only <base>`, clear the batch list, continue.
4. **Waiter exits `1` (red)** → read `red-flush.md` and follow it.
5. **Waiter exits `3`** → **stop the whole loop** (malformed probe, or watch unavailable with no probe). Report the exit code and commands. **Never treat this as green.**
6. **No verification command was composable** → skip step 2: do the step-3 writes immediately; the gate is the workers' green local builds.

## Model tiering

Workers, reviewers and the coordinator all run on **`model: sonnet`** (the coordinator via `/kando-loop` command frontmatter; change `model:` in `.claude/commands/kando-loop.md`, or `inherit`, to override). **Never drop the reviewer to `haiku`** — judging trivial or gamed tests is exactly what the review gate exists for.

## Agent types

`kando-mcp init` installs `kando-worker` and `kando-reviewer` into `.claude/agents/`, tool-restricted (the reviewer can only `get_ticket` and `add_comment`; the worker has no delete/archive tools) for blast radius, not tokens. If a type is unavailable (`Agent type not found`: older `init`, or session started before install), re-dispatch that one agent as `general-purpose` and carry on. Agent definitions are read at session start.

## Worker dispatch (one ticket; hands back at the review gate)

The full contract lives in `agents/kando-worker.md` (installed as `.claude/agents/kando-worker.md`). The prompt is one line:

> KEY-N | board KDO | in-progress "In Progress" | last "Done" | branch kando-loop/<run-id>

Later turns reach the worker by `SendMessage`: `review passed — push the branch`, `block it: <findings>`, or the findings. It hands back **exactly one line**: `ready-for-review|pushed|blocked: <sha> <≤15 words>`; detail goes in its `done` / `blocked` comment.

**`general-purpose` fallback:** read `agents/kando-worker.md` (or `.claude/agents/kando-worker.md`) once and pass its body followed by the line above. Only in this case.

## Reviewer dispatch (independent — never the implementer)

The contract (BLOCKING/ADVISORY, `review · pass N` comment) lives in `agents/kando-reviewer.md`. The prompt is one line:

> KEY-N | diff <base-sha>..HEAD | pass N | prev-sha <previous pass HEAD> (pass ≥ 2)

Same fallback: for `general-purpose`, read `agents/kando-reviewer.md` and pass its body plus that line. The reviewer must be a FRESH agent, never the implementer.

## The `human-needed` bar is HIGH

`human-needed` is a **last resort**: set it ONLY when it is genuinely **impossible to proceed without a human** (a product/scope decision with no defensible default; missing access the worker cannot obtain; an external human action). "Hard", "tedious", "not fully sure" are NOT triggers — the worker decides and proceeds. Before a worker may report `blocked` it MUST have read the code, tried alternative approaches, used systematic debugging, and made a real attempt to reach green. (A ticket the reviewer cannot pass in 3 rounds also lands `human-needed` via `block it`.)

## No silent waits

**No wait may depend on a single notification that might not arrive.**

- Worker dispatch, reviewer dispatch and review round-trips are **synchronous** (`run_in_background: false`, where available). If dispatch is asynchronous (no such parameter, or the call returns before the subagent is done): write the run header before you end your turn, **end your turn explicitly**, and wait — no polling or sleeping. For the notification-never-arrives fallback read `async-fallback.md` and follow it.
- The one long wait — **verification after a flush** — is a heartbeat stream via `Monitor`. **Never run a pipeline watch (`gh run watch` etc.) in your own foreground:** it blocks with no heartbeat and is capped at 10 minutes. A blocking watch is fine *inside* the waiter.
- A wait that produces no output is indistinguishable from one that died.
- **A permission prompt is a silent wait too.** `init` pre-grants the board tools this loop calls; if a dispatch reports a missing permission, re-run `init`.

## Never

- **Never mark a ticket done before its batch's merge commit is on `<base>` AND verification went green.** `pending-ship` is NOT done. Only **you** set done, at step 3 of a green flush.
- **Never let a worker push `<base>`.** Workers push `kando-loop/<run-id>` only; the merge is yours alone.
- **Never hardcode `main`.** `<base>` is what you resolved at run start.
- **Never end a run on a cached "nothing left"** — run the final re-check.
- **Never exit with work left on the branch.** Every stop path flushes first (except a red flush that already reverted).
- **Never leave a fully merged loop branch behind** — retire it per `retire-branch.md`, never with `git branch -D`.
- **Never flush mid-container-story.** **Never ship a batch nobody would deploy on purpose** (a chore rides along); a meaningful standalone story should not wait.
- Never stop to ask for deploy authorization — `/kando-loop` is the standing authorization to push the loop branch, merge to `<base>`, and deploy.
- Never push before the independent review passes; the reviewer is NEVER the implementer.
- Never skip TDD when the change is testable. Never push a red build. Never mark done on a red or malformed verification. Never work a ticket assigned to a human. Never lower the `human-needed` bar.
- **Never start a NEW ticket while a flush is red.** Only a bounded fixer (two at most), then revert and stop.
