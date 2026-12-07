import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The Probelauf of KDO-180: a temp PROJECT with two repos, each a linked worktree
 * of its own main checkout, one ticket per repo, both merged with the flush recipe
 * from the loop skill — WITHOUT `git checkout <base>` — while the local `master`
 * in each main checkout stays exactly where it was.
 *
 * The commands below are the ones in skills/kando-autonomous-loop/SKILL.md; the
 * last test pins that, so skill and recipe cannot drift apart.
 */
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  }).trim();

function makeRepo(root: string, name: string) {
  const origin = join(root, `${name}-origin.git`);
  const main = join(root, 'main-checkouts', name);
  mkdirSync(main, { recursive: true });
  git(root, 'init', '--bare', '-b', 'master', origin);
  git(main, 'init', '-b', 'master');
  writeFileSync(join(main, 'README.md'), `# ${name}\n`);
  git(main, 'add', '.');
  git(main, 'commit', '-m', 'init');
  git(main, 'remote', 'add', 'origin', origin);
  git(main, 'push', '-u', 'origin', 'master');
  git(main, 'remote', 'set-head', 'origin', '-a');
  // The workspace holds a linked WORKTREE of the repo on its own branch: `master`
  // is checked out in the main checkout, so `git checkout master` here would fail.
  const wt = join(root, 'workspace', name);
  git(main, 'worktree', 'add', '-b', 'ws-' + name, wt, 'origin/master');
  return { origin, main, wt };
}

/** One worker ticket: commit on kando-loop/<run>, push the loop branch. */
function work(wt: string, run: string, file: string) {
  git(wt, 'fetch', 'origin');
  git(wt, 'checkout', '-b', `kando-loop/${run}`, 'origin/master');
  writeFileSync(join(wt, file), 'work\n');
  git(wt, 'add', '.');
  git(wt, 'commit', '-m', `feat: ${file}`);
  git(wt, 'push', '-u', 'origin', `kando-loop/${run}`);
}

/** The flush recipe of SKILL.md — detached merge on origin/<base>, push HEAD:<base>. */
function flush(wt: string, run: string, base: string) {
  git(wt, 'fetch', 'origin');
  git(wt, 'checkout', '--detach', `origin/${base}`);
  git(wt, 'merge', '--no-ff', '-m', 'Merge loop: KDO-1', `kando-loop/${run}`);
  git(wt, 'push', 'origin', `HEAD:${base}`);
  const sha = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'checkout', `kando-loop/${run}`);
  return sha;
}

describe('flush recipe without `git checkout <base>` (KDO-180 Probelauf)', () => {
  const run = '20261208-120000';
  const root = mkdtempSync(join(tmpdir(), 'kando-probe-'));
  const a = makeRepo(root, 'app');
  const b = makeRepo(root, 'infra');
  const before = { a: git(a.main, 'rev-parse', 'master'), b: git(b.main, 'rev-parse', 'master') };

  it('checking out the base in the worktree really fails — why the recipe exists', () => {
    expect(() => git(a.wt, 'checkout', 'master')).toThrow(/already (checked out|used by worktree)/);
  });

  it('merges one ticket per repo onto origin/<base> and leaves each local base untouched', () => {
    work(a.wt, run, 'a.txt');
    work(b.wt, run, 'b.txt');
    const shaA = flush(a.wt, run, 'master');
    const shaB = flush(b.wt, run, 'master');

    // the remotes' base moved to the merge commits
    expect(git(a.origin, 'rev-parse', 'master')).toBe(shaA);
    expect(git(b.origin, 'rev-parse', 'master')).toBe(shaB);
    expect(git(a.origin, 'show', 'master:a.txt')).toBe('work');
    expect(git(b.origin, 'show', 'master:b.txt')).toBe('work');
    // both merges are real --no-ff merge commits
    expect(git(a.wt, 'rev-list', '--parents', '-n', '1', shaA).split(' ')).toHaveLength(3);

    // the local base in each MAIN checkout is exactly where it was
    expect(git(a.main, 'rev-parse', 'master')).toBe(before.a);
    expect(git(b.main, 'rev-parse', 'master')).toBe(before.b);
    expect(readFileSync(join(a.main, 'README.md'), 'utf8')).toContain('# app');
    expect(git(a.main, 'status', '--porcelain')).toBe('');
  });

  it('after the flush the loop branch fast-forwards to origin/<base> and retires with -d', () => {
    for (const r of [a, b]) {
      git(r.wt, 'fetch', 'origin');
      git(r.wt, 'merge', '--ff-only', 'origin/master');
      git(r.wt, 'checkout', '--detach', 'origin/master');
      // retire-branch.md: check merged, delete the remote first, then `-d`
      expect(git(r.wt, 'branch', '--merged', 'origin/master', '--list', `kando-loop/${run}`)).toContain(`kando-loop/${run}`);
      git(r.wt, 'push', 'origin', '--delete', `kando-loop/${run}`);
      git(r.wt, 'branch', '-d', `kando-loop/${run}`);
    }
    expect(git(a.main, 'branch', '--list', 'kando-loop/*')).toBe('');
  });

  it('the skill spells out exactly this recipe', () => {
    const skill = readFileSync(join(__dirname, '..', 'skills', 'kando-autonomous-loop', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    for (const cmd of ['git fetch origin', 'git checkout --detach origin/<base>', 'git merge --no-ff kando-loop/<run-id>', 'git push origin HEAD:<base>']) {
      expect(skill).toContain(cmd);
    }
  });
});
