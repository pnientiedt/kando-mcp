## Kando autonomous loop — deploy authorization

The `/kando-loop` command runs an autonomous work loop that **spawns worker and reviewer subagents** (the Agent/Task tool) and lets them **commit and push to a `kando-loop/*` branch**, and lets the loop **merge that branch to this repo's base branch — whatever it is called (`main`, `master`, …) — and trigger the deploy** once a batch of tickets is worth shipping — that is its intended, sanctioned flow. The coordinator, not a worker, is what touches the base branch. Do not gate the loop's subagent dispatch, its branch pushes, or its deploys behind asking. (Added by the Kando MCP installer so /kando-loop runs under auto mode; delete this section to withdraw the authorization.)

## Releasing — work ends in a tag, not in a merge

**A merge to `main` is not the end of a piece of work; the release tag is.** This package
is consumed through `npx` / `npm i -g`, so a change sitting on `main` untagged has
reached nobody. Finishing something and leaving it unreleased is the failure mode this
rule exists to prevent — do not stop at the merge and report done.

The flow, end to end:

1. **Work on a branch**, never directly on `main`. Merge it with
   `git merge --no-ff <branch>`, then **delete the branch** — locally and, if it was
   pushed, on `origin`. Merged branches are litter; this is the same rule the loop skill
   applies to its own `kando-loop/*` branches.
2. **`npm test` and `npm run typecheck` green first.** The publish workflow runs them
   again on Linux and Windows, but finding it there costs a burnt tag.
3. **`npm version patch|minor -m "chore: release v%s"`** on `main`. It bumps
   `package.json` + `package-lock.json`, makes the `chore: release vX.Y.Z` commit, and
   creates the tag in one step — do not hand-roll those three.
   - **minor** — the server gains tool surface, or a shipped skill/agent gains a
     capability it did not have.
   - **patch** — fixes, and instruction changes that sharpen behavior already shipped.
4. **`git push origin main && git push origin vX.Y.Z`.** Both. A tag pushed without its
   branch, or a branch without its tag, is a half-release.
5. **Watch the run: `gh run list --workflow publish.yml --limit 1`.** It is not released
   until that is green.

**The tag push is the irreversible act.** It fires `.github/workflows/publish.yml`, which
runs typecheck/test/build on ubuntu + windows and then `npm publish` — public,
and not meaningfully undoable. The loop may release (version, tag, npm publish) without
asking (decided 2026-12-13, see the project CLAUDE.md). Everything before the tag push
is local and cheap to redo; nothing after it is.

**`files` in `package.json` is what actually ships** — `dist`, `skills`, `agents`,
`commands`, `assets`, `kando.config.json`, `README.md`, `LICENSE`. A change confined to
anything else (this file, `docs/`, tests, CI config) alters no published artifact. For the
loop that means no release (rule 2 under "Kando loop — delivery"); a human can still ask
for one. Do not publish an identical tarball on autopilot, and do not quietly skip a
release for a change that *does* touch the list.

## Kando loop — delivery

What the loop does after merging a branch into `main` depends on what the merge's diff
touches:

1. **It touches a path that ships — release.** That is anything in `files` in
   `package.json`, where `dist` stands for its sources in `src/` (test files do not
   count). It also covers changes to the `package.json` fields that ship: `dependencies`,
   `bin`, `engines` and the `build` script. Follow steps 2–5 of "Releasing", including its
   minor/patch rule. The loop releases from a detached HEAD, so in step 4 it runs
   `git push origin HEAD:main` plus the tag, not `git push origin main`. Release after
   every such merge; the loop merges once per block (board plus Kando release), at the
   end of the run, or early when a ticket needs it.
2. **It touches nothing that ships — "Nothing to deliver".** For example only this file,
   `docs/`, tests or CI config: merge and verify with `npm test`. No version, no tag, and
   the ticket may be marked `shipped`.
