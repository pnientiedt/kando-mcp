# Composing the verification commands

Read this at run start, once, when composing this repo's verification commands. Read the repo — CI config, `Makefile`, `package.json` — and work out how *it* decides a commit is good. You need **at least one** of:

- **`--watch`** (primary): BLOCKS until the outcome is known, exits `0` green / `1` red.
- **`--probe`** (safety net): QUERIES current status and returns immediately, exiting `0` green / `1` red / `2` pending / `4` CI not started. Polled on a backoff so a hung watch cannot strand the loop.

Illustrations, not a menu (Buildkite, Jenkins etc. get commands you write by reading the repo):

| Repo | `--watch` | `--probe` |
|---|---|---|
| GitHub Actions | `gh run watch <run-id> --exit-status` | `sh <tmp>/probe.sh <sha> <owner>/<repo>` (below) |
| GitLab CI | `glab ci status --sha <sha> --wait` | `glab ci status --sha <sha>` wrapped to map to 0/1/2 |
| **No CI at all** | **the repo's own test command, e.g. `npm test`** | *(none — omit it)* |

## GitHub Actions probe

Write this to a file outside every repo (`<tmp>/probe.sh`; needs `sh`). A job that ended **without a single step** and whose annotation starts with "The job was not started because" never ran (`4`), also when earlier jobs of the run were green; any job that really failed keeps it red. **Always pass this probe**: a watch alone reports a run that never started as red.

```sh
# kando GitHub Actions probe: sh probe.sh <sha> <owner/repo>
sha=$1; repo=$2
runs=$(gh run list -R "$repo" --commit "$sha" --json databaseId,status,conclusion \
  --jq '.[] | "\(.databaseId) \(.status) \(.conclusion)"') || exit 3
if [ -z "$runs" ]; then
  # No run 10 minutes after the commit: none will come (path filters), see Pitfalls.
  age=$(gh api "repos/$repo/commits/$sha" --jq '(now - (.commit.committer.date | fromdate)) | floor') || exit 3
  [ "$age" -gt 600 ] && exit 0
  exit 2
fi
echo "$runs" | grep -qv ' completed ' && exit 2
verdict=0
for id in $(echo "$runs" | awk '$3 != "success" && $3 != "skipped" && $3 != "neutral" {print $1}'); do
  jobs=$(gh run view "$id" -R "$repo" --json jobs \
    --jq '.jobs[] | select(.conclusion != "success" and .conclusion != "skipped") | "\(.databaseId) \(.steps | length)"') || exit 3
  [ -n "$jobs" ] || exit 1
  while read -r job steps; do
    [ "$steps" = 0 ] || exit 1
    note=$(gh api "repos/$repo/check-runs/$job/annotations" \
      --jq '[.[] | select(.message | startswith("The job was not started because"))][0].message // ""') || exit 3
    [ -n "$note" ] || exit 1
    echo "not started, run $id: $note"
  done <<EOT
$jobs
EOT
  verdict=4
done
exit $verdict
```

## Pitfalls

- **A local test suite is a watch, never a probe.** Probes have a short per-invocation timeout; a slower suite is killed, reported `pending`, and re-run forever. Pass it as `--watch` and omit `--probe`.
- **The verdict must be the command's exit code, not something it prints.** `gh ... --jq` prints the number and exits 0, so a probe ending `; exit $?` reports green for a pending run. Capture the output and exit with it; the `${s:-3}` fallback makes a failing CLI halt the loop (exit 3) instead of passing.
- **A probe must never return `2` when no run will ever exist.** A push filtered out by path rules triggers no pipeline. Give the probe a grace period: once the sha is on the target branch and no run appeared within it, return `0`.
- If you can compose neither, skip the wait: the gate is the green-local-build rule in `agents/kando-worker.md`.

Armed once per FLUSH, not once per ticket.
