# kando-mcp

An [MCP](https://modelcontextprotocol.io) server that lets **Claude Code** (in any repo) read and edit tickets on a [Kando](https://kando.pnientiedt.de) board — so it can plan and work tasks tracked on a real Kanban board. Cross-platform (Windows, Linux, macOS), installed via `npx`.

> **Heads up — this connects to a shared, hosted Kando instance.**
> `kando-mcp` talks to the hosted Kando at **https://kando.pnientiedt.de**. When you use it, your boards and tickets live on that instance's infrastructure, under your own account. There is no self-hosting option today. Sign up (it's open) at the site, then log in below.

## Install

You need [Node.js 20+](https://nodejs.org). Then:

```bash
# 1. Log in once per machine (stores only a refresh token, never your password)
npx kando-mcp login

# 2. Wire it into a project (run inside the directory you start Claude Code in)
npx kando-mcp init
```

Then **restart Claude Code** in that directory. Confirm it works by asking Claude to “list my Kando boards”.

`init` writes `.mcp.json` (pointing at `npx kando-mcp serve`), drops the `kando` skills/commands + a workflow hook into `.claude/`, and approves the server in `.claude/settings.json`. The loop's tool permissions, including `kando-suite loop ended` (Bash and PowerShell), go into the personal `.claude/settings.local.json`. If git ignores `.claude/hooks/`, the workflow hook is registered there too, and an older entry in `settings.json` is removed. It never commits secrets.

**Install where you start the agent, not at the repo root.** The target is a Claude *project* directory, so a package inside a monorepo works: `cd packages/api && npx kando-mcp init` installs there and nowhere else. Git is not required at all — only `/kando-loop` needs a repo, and it needs one at run time. Inside a work tree `init` also adds `.claude/settings.local.json` to that directory's own `.gitignore`; outside one there is nothing to ignore and no `.gitignore` is created.

## Authentication

`login` performs a one-time Amazon Cognito SRP sign-in and stores **only the refresh token** in your OS config dir:

| OS | Location |
|----|----------|
| Linux | `~/.config/kando/credentials.json` (or `$XDG_CONFIG_HOME/kando`) |
| macOS | `~/Library/Application Support/kando/credentials.json` |
| Windows | `%APPDATA%\kando\credentials.json` |

The token is valid for **90 days**; the server warns you when fewer than 5 days remain. Re-run `npx kando-mcp login` to refresh it, or `npx kando-mcp logout` to remove it.

### CI / advanced: environment overrides

`serve` resolves credentials in this order (first match wins):

1. `KANDO_REFRESH_TOKEN` — a refresh token, refresh-only.
2. `KANDO_EMAIL` + `KANDO_PASSWORD` — full SRP login each start.
3. The stored token from `kando-mcp login`.

Use the env vars for CI or a repo-scoped credential; they take precedence over the stored token.

## Authorization

Access is **per board**. The account you log in as only sees boards it is a member of — invite it (or be invited) as **EDITOR** to work a board, **VIEWER** for read-only. `kando-mcp` exposes no board/column/member admin: it is EDITOR-or-less by design.

## Tools

- **Read:** `list_boards`, `get_board`, `get_ticket`, `search_tickets`
- **Tickets:** `create_story`, `create_subtask`, `update_ticket`, `move_ticket`, `reorder_ticket`, `archive_ticket`, `unarchive_ticket`, `delete_ticket`
- **Comments:** `list_comments`, `add_comment`, `edit_comment`, `delete_comment`
- **Images:** `get_image` (look at an embedded `/attachments/...` image), `upload_image` (upload a local png/jpeg/gif/webp, get a markdown snippet back)
- **Decisions:** `create_decision`, `list_decisions`, `resolve_decision`, `reopen_decision`
- **Tags:** `create_tag`, `update_tag`, `delete_tag`
- **Releases:** `create_release`, `update_release`, `delete_release`
- **Loop:** `next_task` (optionally block by block: board + release), `ensure_tag`

### Response shape

Responses are deliberately lean: **lists identify, `get_ticket` explains.** `get_board`
and `search_tickets` return `KEY-N`, title, column, tags and assignee — **never ticket
bodies** — and mutations return a short ack (`{"ticket":"TSK-42","col":"In Progress"}`)
rather than the whole object. `get_ticket` is the one tool that returns a body. On a real
60-ticket board that is ~2,800 tokens instead of ~163,000.

Nothing needs a UUID: columns, tags, releases and members are addressed by **label,
name and email**, plus `"me"` for the account you logged in as.

Boards are addressed by **key** (e.g. `TSK`); tickets by **`KEY-N`** (e.g. `TSK-42`). `move_ticket` changes a ticket's column (status); `reorder_ticket` changes its priority within its peer group — they're separate on purpose, so neither wipes the other.

A ticket can be **blocked by** other tickets on the same board. `get_ticket` reports
`blockedBy` (their `KEY-N`s) and `blocked: true` while any of them is unresolved;
whether a blocker still counts is resolved by Kando itself (Done, archived or deleted
stops blocking), so every tool agrees. `search_tickets` reports `blocked` on each row,
and `next_task` never returns a blocked ticket, nor the subtasks of a blocked container
story. Set one with `blockedBy` on
`update_ticket` / `create_story` / `create_subtask`; `[]` clears.

A **decision** is a human-gate primitive, not a unit of work: it pauses to ask a human to
pick among rated/reasoned options, or supply a custom answer, rather than tracking
something to do. Addressed as **`KEY-D-N`** — its own namespace, never a ticket ref and
vice versa, so it never shows up in `get_ticket` or `search_tickets`. `create_decision`
raises one, with optional `keywords` (up to 10, 40 chars each) so a workflow run can find
its own decisions again later. The poll pattern is the point of `list_decisions`:
`list_decisions(board, filter:'history', keyword, resolvedAfter)` on a schedule, feeding
the response's `latestResolvedAt` back in as the next call's `resolvedAfter`, is how an
automated process waits for a human without blocking synchronously — each poll returns
only what resolved since the last one. `resolvedAfter` is rejected outside
`filter:'history'` rather than silently ignored. When a human states their choice in chat
instead, `resolve_decision(decision, chosenOption)` (by an option's label or id) or
`resolve_decision(decision, customOption: {label, reasoning?})` resolves it directly;
`reopen_decision` undoes a resolution.

`search_tickets` searches **across boards** (omit `boards` for all of them), filtered
server-side: `tags` + `tagMode`, `releases`, `assignees` (`userSub` or `"me"`),
`columns`, `text`, `kind`, `archived` (`live`/`archived`/`all` — this replaces the old
`list_archived`), `snoozed`, `limit`. `truncated: true` means the result was cut off —
narrow it; there is no cursor.

Comments follow the same rule: **`TSK-42-3` is the third comment on `TSK-42`**, and that
key is all `edit_comment` and `delete_comment` need — no separate ticket argument. The
ordinal is never reused, so deleting `TSK-42-3` leaves a gap rather than renumbering the
comments after it, and a key you read stays valid.

`get_ticket` inlines a ticket's **10 most recent** comments — its own only, never a
subtask's — and reports `earlierComments` when there are more. `list_comments` returns
all of them.

The bundled `kando` skill treats the two as different things: **the body is the human's
spec, comments are the agent's record.** Claude posts its plan, its review findings and
what it changed as comments, and leaves the description you wrote alone.

## Pinning

`init` wires `npx -y kando-mcp serve`, which uses the latest published version. To pin, edit `.mcp.json` to `npx -y kando-mcp@0.1 serve` (or an exact version).

## Skills & commands

`init` installs the `kando`, `kando-brainstorm`, `kando-refine`, and `kando-autonomous-loop` skills plus the `/kando-brainstorm`, `/kando-loop` and `/kando-refine` commands. See each skill for details. Together they cover a piece of work end to end: `/kando-brainstorm` turns a loose idea into an agreed design and lands it as a refined ticket, `/kando-refine` sharpens a ticket that already exists into a spec, and `/kando-loop` autonomously works tickets to completion.

`/kando-brainstorm` is the front door when nothing is written down yet. It's an interactive design conversation — one question at a time, 2–3 approaches with a recommendation, the design presented in sections for your approval — and it writes nothing until you approve. Then it creates a story whose body is a `## 📋 Specification` in the same shape `/kando-refine` produces, tags it `refined`, and stops there. It never writes code: the ticket is the deliverable.

`/kando-loop` works tickets **one at a time** but ships them **in batches**. Each ticket is implemented test-first, reviewed by an independent agent, and parked on a per-run `kando-loop/*` branch under a `pending-ship` tag. At the end of a block — one board plus one Kando release — and before the run exits (earlier only when a ticket needs a delivered state or demands a release), the loop merges it to your repo's base branch (resolved from `origin/HEAD`, so `master` and `develop` repos work unchanged) and runs your full verification **once for the batch**. A release with ten tickets therefore costs one deploy and one suite run, not ten. The coordinator, workers and reviewers all run on Sonnet by default (`/kando-loop` sets `model: sonnet` in its command frontmatter); to run the coordinator on your session model instead, set `model: inherit` in `.claude/commands/kando-loop.md`. Only then do its tickets reach the last column. If a batch goes red, the loop fixes forward twice under the same review gate; then it takes out a clearly guilty ticket and delivers the rest once more, or reverts the merge. A CI run the provider never started (quota, billing) is neither: the loop leaves the tickets parked, stops, and finishes them on a later run.

**Projects with several repos.** Start `/kando-loop` in a project folder whose subfolders are repos (typically worktrees): the worker picks the repo per ticket (hint: a `repo:<name>` tag), and each touched repo gets its own `kando-loop/<run-id>` branch, `<base>`, verification, delivery and flush. Merging never checks out `<base>` — it merges on a detached `origin/<base>` and pushes `HEAD:<base>`, so a local base in the main checkout is never touched. How a repo is *delivered* is described by the repo itself, in a `## Kando loop — delivery` section of its `CLAUDE.md` (`init` adds a stub). The loop works **refined tickets only**; several boards (`/kando-loop KDO KSU`) are one joint selection. `--run <id>` fixes the run id from outside; `--wait` keeps the loop alive when nothing is workable and re-checks sparsely. Role tag names live in `.claude/kando.json` (`tags`), and `.mcp.json` pins `kando-mcp@<version>` so server and skills update together.

It verifies each shipped batch with **commands it composes by reading your repo** — GitHub Actions, GitLab CI, a `Makefile` target, or just your test suite. There is no CI configuration to write.

A background waiter (`.claude/hooks/kando-verify-wait.mjs`) runs them and reports the verdict through exit codes. It takes a **watch** (blocks until the outcome is known — the fast path) and/or a **probe** (polled status query — the safety net), and needs at least one. With both, whichever answers first wins, so a watch that hangs or dies can never strand the loop. A repo with no CI just gets a watch: its test suite runs to completion, however long it takes.

## Configuration & tests

Two committed configs, and the one the tests use is **not** the one the server uses. Both hold nothing but public ids — the same values any browser is served — and neither holds a credential.

| | `kando.config.json` | `kando.config.dev.json` |
|---|---|---|
| Stage | the hosted **production** Kando | the maintainer's **dev** stage |
| Read by | the installed server: `serve`, `login`, `init` — real work on your real boards | `src/live.e2e.test.ts` only; excluded from the published package |

They are separate on purpose: the stages differ only by opaque ids, so a test that inherited its target from the shipped config could run against production and still look green.

`npm test` runs the whole suite **offline** — no network, no account needed. The one test that talks to a real backend, `src/live.e2e.test.ts`, is skipped unless you opt in:

```bash
KANDO_LIVE=1 npx vitest run src/live.e2e.test.ts
```

It needs an account on the target stage. Put `KANDO_TEST_EMAIL` / `KANDO_TEST_PASSWORD` in the environment, or in a gitignored `.env.test.local` — copy `.env.test.local.example` and fill it in. Real environment variables win over the file, so CI supplies the same names as secrets with no code change.

**Targeting your own stage** instead of the dev default: set `KANDO_TEST_REGION`, `KANDO_TEST_POOL_ID`, `KANDO_TEST_CLIENT_ID`, and `KANDO_TEST_GRAPHQL_URL` — **all four or none**. A partial set is refused by name, because it would otherwise sign in to one stage's Cognito pool and write through another's API. As a backstop the resolver **refuses the production pool outright**, however it was supplied; `KANDO_ALLOW_PROD=1` overrides that, and you should not need it.

The test creates boards under random 8-letter keys and deletes them, which also frees the global `BOARDKEY#<KEY>` registry entry. That cleanup is asserted rather than assumed: one case deletes a board and then re-claims the same key, which only succeeds if the entry was really released. A failed delete fails the run loudly and names the board to remove by hand.

## License

MIT © 2026 Phillip Nientiedt
