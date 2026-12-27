import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Windows checkouts may use CRLF; normalize so size caps and anchored regexes behave the same everywhere.
const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

const skill = read(
  join(__dirname, '..', 'skills', 'kando-autonomous-loop', 'SKILL.md'));

const skillDir = join(__dirname, '..', 'skills', 'kando-autonomous-loop');
const ref = (name: string) => read(join(skillDir, name));
const asyncFallback = ref('async-fallback.md');
const redFlush = ref('red-flush.md');

describe('kando-autonomous-loop slimmed skill + reference files', () => {
  const refs = ['red-flush.md', 'async-fallback.md', 'verify-commands.md', 'retire-branch.md', 'multi-repo.md', 'wait-mode.md', 'finish.md', 'blocks.md', 'ci-not-started.md'];

  it('SKILL.md is at most 18 KB', () => {
    expect(Buffer.byteLength(skill, 'utf8')).toBeLessThanOrEqual(18 * 1024);
  });

  it.each(refs)('%s exists and SKILL.md says when to read it', (f) => {
    expect(ref(f).length).toBeGreaterThan(200);
    expect(skill).toMatch(new RegExp(`[Rr]ead \`${f.replace('.', '\\.')}\``));
  });

  it('references live under skills/ (shipped via package files) and init copies the tree', () => {
    const pkg = JSON.parse(read(join(__dirname, '..', 'package.json')));
    expect(pkg.files).toContain('skills');
    expect(read(join(__dirname, 'init.ts'))).toMatch(/for \(const dir of \['skills'/);
  });
});

describe('kando-autonomous-loop branch pruning', () => {
  it('prunes leftovers before cutting the new loop branch', () => {
    const prune = skill.indexOf("git branch --merged origin/<base> --list 'kando-loop/*'");
    const cut = skill.indexOf('git worktree add -b kando-loop/<run-id>');
    expect(prune).toBeGreaterThan(-1);
    expect(cut).toBeGreaterThan(-1);
    expect(prune).toBeLessThan(cut);
  });

  it('warns never to delete the branch you are on / the current run-id', () => {
    expect(skill).toMatch(/never delete the (current|run's own) (loop )?branch/i);
  });
});

describe('kando-autonomous-loop async dispatch', () => {
  it('treats run_in_background: false as "where available", not a given', () => {
    expect(skill).toMatch(/run_in_background: false`[^.\n]*where available|where available[^.\n]*run_in_background: false/i);
    expect(skill).not.toMatch(/are \*\*synchronous\*\* \(`run_in_background: false`\)/);
  });

  it('tells the coordinator to end its turn and wait when dispatch is async', () => {
    expect(skill).toMatch(/dispatch is asynchronous/i);
    expect(skill).toMatch(/end your turn/i);
  });

  it('writes the run header before ending the turn', () => {
    expect(skill).toMatch(/run header[^.\n]*before (you )?end/i);
  });

  it('has a fallback for a missing notification using board state and branch commits', () => {
    expect(asyncFallback).toMatch(/ScheduleWakeup/);
    expect(asyncFallback).toMatch(/notification never arrives/i);
    expect(asyncFallback).toMatch(/commit alone is never/i);
  });
});

describe('kando-autonomous-loop async fallback evidence', () => {
  it('defines evidence per wait: new comment after dispatch, sha before SendMessage, review pass comment', () => {
    expect(asyncFallback).toMatch(/posted after the (dispatch|SendMessage)/i);
    expect(asyncFallback).toMatch(/only completion evidence/i);
    expect(asyncFallback).toMatch(/commit alone is never (sufficient|evidence)/i);
    expect(asyncFallback).not.toMatch(/or a new commit past the sha/i);
    expect(asyncFallback).toMatch(/1800/);
    expect(asyncFallback).toMatch(/review · pass <round>/);
  });

  it('bounds the fallback and never redispatches', () => {
    expect(asyncFallback).toMatch(/after 3 wakes|at most 3 wakes/i);
    expect(asyncFallback).toMatch(/human-needed[^.\n]*blocked|blocked[^.\n]*human-needed/i);
    expect(asyncFallback).toMatch(/never redispatch/i);
  });

  it('names the armed wake as the only permitted timer and points the fixer dispatch to No silent waits', () => {
    expect(asyncFallback).toMatch(/only permitted timer/i);
    expect(redFlush).toMatch(/where available[^\n]*No silent waits[^\n]*\n?[^\n]*synthetic/i);
  });
});

describe('kando-autonomous-loop async fallback edge cases', () => {
  it('ignores stale wakes and uses ls-remote as push-round evidence', () => {
    expect(asyncFallback).toMatch(/stale[^.\n]*ignore it|ignore[^.\n]*stale/i);
    expect(asyncFallback).toMatch(/git ls-remote origin kando-loop\/<run-id>/);
    expect(asyncFallback).toMatch(/review passed — push the branch[^\n]*(no new `done`|ls-remote)/);
  });
});

describe('kando-autonomous-loop dirty tree message', () => {
  it('names installer files as the cause when they are the only dirt', () => {
    expect(skill).toMatch(/only dirt[^.]*kando-mcp init|kando-mcp init[^.]*only dirt/i);
    expect(skill).toMatch(/chore: kando-mcp installieren|commit them/i);
  });
});

describe('kando-autonomous-loop coordinator model', () => {
  const command = read(join(__dirname, '..', 'commands', 'kando-loop.md'));
  const readme = read(join(__dirname, '..', 'README.md'));

  it('command frontmatter pins the coordinator to sonnet', () => {
    const fm = command.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
    expect(fm).toMatch(/^model: sonnet$/m);
  });

  it('skill no longer exempts the coordinator from model tiering', () => {
    expect(skill).not.toMatch(/do not override your own model/i);
    expect(skill).not.toMatch(/You are the exception/);
    expect(skill).toMatch(/coordinator[^.\n]*sonnet/i);
  });

  it('skill still forbids a haiku reviewer', () => {
    expect(skill).toMatch(/Never drop the reviewer to `haiku`/);
  });

  it('README names the coordinator model and how to override it', () => {
    expect(readme).toMatch(/coordinator[^\n]*sonnet/i);
    expect(readme).toMatch(/model: inherit|\/model/);
  });
});

describe('kando-autonomous-loop minimal dispatch + contract in agent files', () => {
  const worker = read(join(__dirname, '..', 'agents', 'kando-worker.md'));
  const reviewer = read(join(__dirname, '..', 'agents', 'kando-reviewer.md'));

  const templateLines = (heading: string) => {
    const m = skill.match(new RegExp(`^## ${heading}[^\\n]*\\n([\\s\\S]*?)(?=^## )`, 'm'));
    return (m?.[1] ?? '').split('\n').filter((l) => l.startsWith('> '));
  };

  it('worker dispatch template is minimal (<= 300 chars)', () => {
    const lines = templateLines('Worker dispatch');
    expect(lines.length).toBe(1);
    expect(lines[0].length).toBeLessThanOrEqual(300);
    expect(lines[0]).toMatch(/KEY-N/);
    expect(lines[0]).toMatch(/in-progress/);
  });

  it('reviewer dispatch template is minimal (<= 300 chars)', () => {
    const lines = templateLines('Reviewer dispatch');
    expect(lines.length).toBe(1);
    expect(lines[0].length).toBeLessThanOrEqual(300);
    expect(lines[0]).toMatch(/<base-sha>\.\.HEAD/);
  });

  it('skill no longer spells out the full worker/reviewer contract', () => {
    expect(skill).not.toMatch(/You are a Kando worker\. Work ONLY/);
    expect(skill).not.toMatch(/You are an INDEPENDENT code reviewer/);
  });

  it('skill points the general-purpose fallback at the agent files', () => {
    expect(skill).toMatch(/general-purpose[^\n]*agents\/kando-worker\.md|agents\/kando-worker\.md[^\n]*general-purpose/);
    expect(skill).toMatch(/agents\/kando-reviewer\.md/);
  });

  it('worker agent carries the full contract', () => {
    expect(worker).toMatch(/Tag `claude` FIRST/);
    expect(worker).toMatch(/RED/);
    expect(worker).toMatch(/review passed — push the branch/);
    expect(worker).toMatch(/block it/);
    expect(worker).toMatch(/Never push the (repo's )?base branch/i);
    expect(worker).toMatch(/exactly (ONE|one) line/);
    expect(worker).toMatch(/ready-for-review\|pushed\|blocked: <sha>/);
    expect(worker).toMatch(/test-driven-development/);
    expect(worker).toMatch(/do not load the `kando` skill|Do NOT load the `kando` skill/i);
    expect(worker).not.toMatch(/follow the `kando` and `test-driven-development` skills/);
    expect(worker).not.toMatch(/dispatching prompt carries the full working contract/);
  });

  it('worker agent does not list the Skill-loading of kando', () => {
    expect(worker).not.toMatch(/Follow the `kando` skill's record-then-code gate/);
  });

  it('reviewer agent carries BLOCKING/ADVISORY and the pass comment', () => {
    expect(reviewer).toMatch(/\*\*BLOCKING\*\*/);
    expect(reviewer).toMatch(/\*\*ADVISORY\*\*/);
    expect(reviewer).toMatch(/review · pass N/);
    expect(reviewer).toMatch(/git diff <base-sha>\.\.HEAD/);
    expect(reviewer).toMatch(/gamed|trivial/);
  });

  it('skill no longer requires workers to follow the kando skill', () => {
    expect(skill).not.toMatch(/Every worker follows both/);
  });
});

describe('human-needed bar is preserved', () => {
  const worker = read(join(__dirname, '..', 'agents', 'kando-worker.md'));
  for (const [name, text] of [['skill', skill], ['worker agent', worker]] as const) {
    it(`${name} requires a real attempt before blocked`, () => {
      expect(text).toMatch(/MUST have read the code, tried alternative approaches, used systematic debugging/);
      expect(text).toMatch(/real attempt to reach green/);
    });
  }
});

describe('cheaper review rounds (KDO-176)', () => {
  const worker = read(join(__dirname, '..', 'agents', 'kando-worker.md'));
  const reviewer = read(join(__dirname, '..', 'agents', 'kando-reviewer.md'));

  it('worker must self-check each acceptance criterion against a test before ready-for-review', () => {
    expect(worker).toMatch(/acceptance criteri/i);
    expect(worker).toMatch(/each criterion|every criterion|per criterion/i);
    expect(worker).toMatch(/not (done|finished)/i);
  });

  it('reviewer lists what does NOT block and defaults doubt to ADVISORY', () => {
    expect(reviewer).toMatch(/does NOT block|never block|NOT blocking/);
    for (const w of ['style', 'naming', 'alternative', 'could also be tested', 'doc wording']) {
      expect(reviewer.toLowerCase()).toContain(w);
    }
    expect(reviewer).toMatch(/in doubt[^\n]*ADVISORY|doubt[^\n]*ADVISORY/i);
  });

  it('reviewer does a delta review from pass 2', () => {
    expect(reviewer).toMatch(/pass 2/);
    expect(reviewer).toMatch(/<prev-sha>\.\.HEAD/);
    expect(reviewer).toMatch(/review · pass N-1/);
    expect(reviewer).toMatch(/only (if|when) needed/i);
    expect(reviewer).toMatch(/fresh/i);
  });

  it('skill reviewer dispatch passes the previous sha', () => {
    expect(skill).toMatch(/prev-sha/);
  });

  it('worker and reviewer trim test output', () => {
    expect(worker).toMatch(/2>&1 \| tail -n 40/);
    expect(reviewer).toMatch(/2>&1 \| tail -n 40/);
  });
});


describe('multi-repo loop, --wait, --run, always refined (KDO-180)', () => {
  const multiRepo = ref('multi-repo.md');
  const waitMode = ref('wait-mode.md');
  const worker = read(join(__dirname, '..', 'agents', 'kando-worker.md'));
  const reviewer = read(join(__dirname, '..', 'agents', 'kando-reviewer.md'));
  const command = read(join(__dirname, '..', 'commands', 'kando-loop.md'));
  const everything = [skill, multiRepo, waitMode, ref('retire-branch.md'), ref('red-flush.md')].join('\n');

  it('never merges via `git checkout <base>` — detached merge on origin/<base>, push HEAD:<base>', () => {
    expect(everything).not.toMatch(/git checkout <base>/);
    expect(skill).toMatch(/git checkout --detach origin\/<base>/);
    expect(skill).toMatch(/git merge --no-ff kando-loop\/<run-id>/);
    expect(skill).toMatch(/git push origin HEAD:<base>/);
    expect(skill).toMatch(/fast-forwarded[^\n]*(very end|retire-branch)/i);
  });

  it('retires the branch from a detached head, not by checking out <base>', () => {
    expect(ref('retire-branch.md')).toMatch(/worktree remove/);
    expect(ref('retire-branch.md')).not.toMatch(/git checkout <base>/);
  });

  it('multi-repo.md: repo discovery, repo choice by the worker, repo:<name> hint', () => {
    expect(multiRepo).toMatch(/subfolders? with a `\.git`|sub-?folders? containing `\.git`/i);
    expect(multiRepo).toMatch(/starting folder is itself a repo[^\n]*(as before|unchanged|like today)/i);
    expect(multiRepo).toMatch(/repo:<name>/);
    expect(multiRepo).toMatch(/worker (chooses|picks)/i);
  });

  it('multi-repo.md: per touched repo its own branch, <base>, verification, delivery and flush', () => {
    for (const w of ['loop branch', '<base>', 'verification', 'delivery', 'flush']) {
      expect(multiRepo.toLowerCase()).toContain(w.toLowerCase());
    }
    expect(multiRepo).toMatch(/per (touched )?repo|each (touched )?repo/i);
    expect(multiRepo).toMatch(/first touch/i);
  });

  it('multi-repo.md: a ticket over two repos ships only when both flushes are green', () => {
    expect(multiRepo).toMatch(/both|every (touched )?repo/i);
    expect(multiRepo).toMatch(/shipped[^\n]*(green|all)/i);
  });

  it('multi-repo.md: delivery comes from the repo CLAUDE.md section "Kando loop — delivery"', () => {
    expect(multiRepo).toContain('## Kando loop — delivery');
    expect(multiRepo).toMatch(/no delivery[^\n]*merge[^\n]*verif|merge and verif/i);
  });

  it('skill always passes requireTag with the refined tag and explains "not refined"', () => {
    expect(skill).toMatch(/next_task\([^)]*requireTag/);
    expect(skill).toMatch(/\.claude\/kando\.json/);
    expect(skill).toMatch(/tags\.refined|`refined`/);
    expect(skill).toMatch(/not refined/i);
    expect(skill).toMatch(/targets/);
  });

  it('skill selects over ALL boards as ONE joint next_task', () => {
    expect(skill).toMatch(/one (joint|shared) (selection|call)|jointly|a single `next_task`/i);
  });

  it('--run <id> fixes the run id, in the command and the skill', () => {
    expect(command).toMatch(/--run/);
    expect(skill).toMatch(/--run <id>/);
    expect(skill).toMatch(/<run-id>[^\n]*(given|supplied|from outside)|(given|supplied)[^\n]*<run-id>/i);
  });

  it('--wait: keep checking sparsely without Claude cost, flush first, visible waiting state', () => {
    expect(command).toMatch(/--wait/);
    expect(skill).toMatch(/--wait/);
    expect(skill).toMatch(/Read `wait-mode\.md`/);
    expect(waitMode).toMatch(/flush/i);
    expect(waitMode).toMatch(/Monitor/);
    expect(waitMode).toMatch(/waiting/i);
    expect(waitMode).toMatch(/backoff|longer interval|sparse/i);
    expect(waitMode).toMatch(/no (Claude|model) (cost|tokens)|without (spending|using) (Claude|tokens)/i);
  });

  it('command still accepts a single ticket and lists the flags', () => {
    expect(command).toMatch(/argument-hint:[^\n]*--wait[^\n]*--run|argument-hint:[^\n]*--run[^\n]*--wait/);
    expect(command).toMatch(/KDO-173|KEY-N/);
  });

  it('worker: picks repos by the ticket, names touched repos in the hand-back and done comment', () => {
    expect(worker).toMatch(/repo:<name>/);
    expect(worker).toMatch(/touched repos?/i);
    expect(worker).toMatch(/done[^\n]*(comment)?[^\n]*repos?|repos?[^\n]*done/i);
    expect(worker).toMatch(/kando-loop\/<run-id>[^\n]*(each|every|per)|(each|every|per)[^\n]*kando-loop\/<run-id>/i);
    // contract anchors the older tests rely on stay intact
    expect(worker).toMatch(/ready-for-review\|pushed\|blocked: <sha>/);
  });

  it('worker reads role tag names from .claude/kando.json', () => {
    expect(worker).toMatch(/\.claude\/kando\.json/);
  });

  it('reviewer: reviews the diff per touched repo', () => {
    expect(reviewer).toMatch(/git -C/);
    expect(reviewer).toMatch(/repo/i);
    expect(reviewer).toMatch(/git diff <base-sha>\.\.HEAD/);
  });

  it('dispatch templates stay minimal', () => {
    const m = skill.match(/^> KEY-N \|[^\n]*$/gm) ?? [];
    expect(m.length).toBeGreaterThanOrEqual(2);
    for (const l of m) expect(l.length).toBeLessThanOrEqual(300);
  });
});


describe('project mode: repo discovery, git -C, delivery gate (KDO-181)', () => {
  const mr = ref('multi-repo.md');
  it('repo discovery on the own level incl. submodule exception, never upward', () => {
    expect(mr).toMatch(/\*\*own level\*\* only/);
    expect(mr).toMatch(/Submodules do not count/);
    expect(mr).toMatch(/never walk up/i);
    expect(skill).toMatch(/submodules excluded/i);
  });
  it('project repo: branch, review, merge like any other, but only merged and verified', () => {
    expect(mr).toMatch(/\*\*project repo\*\*/);
    expect(mr).toMatch(/The project repo\*\* has no delivery section[^\n]*only merged and verified/);
  });
  it('branch rule: reuse an existing kando-loop/<run-id>, else cut from origin/<base> in every repo', () => {
    expect(mr).toMatch(/already on `kando-loop\/<run-id>`[^\n]*use it as is/);
    expect(mr).toMatch(/worktree add -b kando-loop\/<run-id>[^\n]*origin\/<base>` — in every repo of the list, the project repo included/);
  });
  it('git -C <repo> for every git command, also the project repo, never a bare git', () => {
    expect(mr).toMatch(/Every git command in project mode is `git -C <repo>/);
    expect(mr).toMatch(/also for the project repo, i\.e\. `git -C <start folder>/);
    expect(mr).toMatch(/Never a bare `git` without `-C`/);
    expect(mr).toMatch(/bare `git` snippets in SKILL\.md's flush read as `git -C <repo>`/);
    expect(skill).toMatch(/every git there is `git -C <repo>`/);
  });
  it('symlink guard: files reached only through a symlink outside the list are never committed', () => {
    expect(mr).toMatch(/\*\*Symlink guard:\*\*[^\n]*never commit it[^\n]*human-needed/);
  });
  it('clean tree per repo at first touch, human-needed only for that ticket, run continues', () => {
    expect(mr).toMatch(/\*\*Clean tree\*\*: check it per repo, at first touch[^\n]*only that ticket\*\* `human-needed`[^\n]*the run continues/);
  });
  it('delivery gate: unfilled/missing -> human-needed instead of shipped; only explicit "Nothing to deliver" ships; in SKILL.md too', () => {
    expect(mr).toMatch(/delivery-unfilled/);
    expect(mr).toMatch(/\*\*remove `pending-ship`\*\*[^\n]*`human-needed`[^\n]*delivery in `<repo>` not described/);
    expect(mr).toMatch(/Do not move the ticket to the last column, and never mark it `shipped`/);
    expect(mr).toMatch(/Only an explicit "Nothing to deliver" lets it ship/);
    expect(mr).toMatch(/except the \*\*delivery gate\*\*[^\n]*single repo too/);
    expect(skill).toMatch(/Gate, single repo too[^\n]*delivery-unfilled[^\n]*remove `pending-ship`[^\n]*`human-needed`[^\n]*do not move to the last column[^\n]*only an explicit "Nothing to deliver" allows `shipped`/);
  });
  it('the old "no delivery section -> merge and verify only" is gone', () => {
    const both = skill + '\n' + mr;
    expect(both).not.toMatch(/No delivery section, or "nothing to deliver"/i);
    expect(both).not.toMatch(/repos without one are merged and verified only/i);
    expect(both).not.toMatch(/a code repo without one is merged and verified, but/i);
  });
  it('start message: repos, which is the project repo, delivery sections missing or unfilled', () => {
    expect(mr).toMatch(/\*\*Start message\.\*\*[^\n]*the repos found and which one is the project repo[^\n]*delivery section is missing or not filled in/);
  });
});

describe('kando-autonomous-loop worktrees and handover (KDO-186)', () => {
  const multi = ref('multi-repo.md');
  const retire = ref('retire-branch.md');
  const all = [skill, multi, retire, ref('finish.md')].join('\n');

  it('prescribes one worktree per run and repo under .kando-loop/<run-id>/<repo>', () => {
    expect(multi).toMatch(/git -C <repo> worktree add[^\n]*\.kando-loop\/<run-id>\/<repo>/);
    expect(skill).toMatch(/\.kando-loop\/<run-id>/);
  });

  it('forbids working in the main checkout and keeps the suite-workspace case', () => {
    expect(multi).toMatch(/never the main checkout/i);
    expect(multi).toMatch(/already on `kando-loop\/<run-id>`/);
  });

  it('releases and delivers from the worktree, without a clone or a checked-out <base>', () => {
    expect(all).toMatch(/release[^\n]*from the worktree|from the worktree[^\n]*release/i);
    expect(all).toMatch(/no (extra )?clone/i);
  });

  it('hands over per touched repo: fast-forward only, three cases', () => {
    expect(retire).toContain('git fetch origin <base>:<base>');
    expect(retire).toContain('git merge --ff-only origin/<base>');
    expect(retire).toMatch(/not checked out/i);
    expect(retire).toMatch(/checked out and clean/i);
  });

  it('touches nothing on divergence or uncommitted changes, and reports why', () => {
    expect(retire).toMatch(/diverg|own commit/i);
    expect(retire).toMatch(/uncommitted changes/i);
    expect(retire).toMatch(/touch nothing/i);
  });

  it('removes worktrees and loop branches at the end', () => {
    expect(retire).toMatch(/git -C <repo> worktree remove/);
  });

  it('final report carries a handover block, one line per repo', () => {
    const fin = ref('finish.md');
    expect(fin).toMatch(/handover block/i);
    expect(fin).toMatch(/one line per repo/i);
    expect(fin).toMatch(/before → after/);
  });
});

describe('kando-autonomous-loop reports its end to the Kando-Suite (KDO-214, V-169)', () => {
  const finish = ref('finish.md');
  const report = finish.slice(finish.indexOf('## Report the end'), finish.indexOf('## Final summary'));

  it('names the call with --run and --reason, only under KANDO_SUITE_LOOP', () => {
    expect(report).toContain('kando-suite loop ended --run <run-id> --reason <reason>');
    expect(report).toMatch(/only if the environment variable `KANDO_SUITE_LOOP` is set/i);
    expect(report).toMatch(/never its value/i);
    expect(report).toMatch(/exactly once/i);
  });

  it.each(['exhausted', 'stalled', 'max-tasks', 'circuit-breaker', 'red-flush'])('names the stop reason %s', (r) => {
    expect(report).toContain(`\`${r}\``);
  });

  it('exempts wait mode, ignores failures, falls back to PowerShell', () => {
    expect(report).toMatch(/`--wait`[^\n]*(waiting|wait mode)[^\n]*(not report|nothing is reported)/i);
    expect(report).toMatch(/ignore (any|a) failure/i);
    expect(report).toMatch(/PowerShell tool/);
  });

  it('comes after the branch cleanup and before the final summary', () => {
    const retire = finish.indexOf('retire-branch.md');
    const call = finish.indexOf('kando-suite loop ended');
    expect(retire).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(retire);
    expect(finish.indexOf('## Final summary')).toBeGreaterThan(call);
  });

  it('every final stop leads to finish.md, also those without a final re-check', () => {
    expect(skill).toMatch(/every final stop[^\n]*max-tasks[^\n]*circuit breaker[^\n]*red flush[^\n]*read `finish\.md`/i);
    expect(redFlush).toContain('finish.md');
    expect(ref('wait-mode.md')).toContain('finish.md');
  });
});

describe('kando-autonomous-loop end report: remaining stops (KDO-214 review)', () => {
  it('waiter exit 3 and a refusal to start lead to finish.md too', () => {
    expect(skill).toMatch(/every final stop[^\n]*waiter exit `3`[^\n]*refusal to start[^\n]*read `finish\.md`/i);
    expect(skill).toMatch(/Waiter exits `3`[^\n]*finish\.md/);
  });

  it('says how to check KANDO_SUITE_LOOP', () => {
    expect(ref('finish.md')).toContain('echo "$KANDO_SUITE_LOOP"');
    expect(ref('finish.md')).toContain('$env:KANDO_SUITE_LOOP');
  });

  it('retire-branch.md also covers stops without a re-check', () => {
    expect(ref('retire-branch.md')).toMatch(/max-tasks/);
  });
});

describe('follow-up tickets are never created untagged (KDO-216, V-228)', () => {
  const worker = read(join(__dirname, '..', 'agents', 'kando-worker.md'));
  const finish = ref('finish.md');
  const section = (text: string) => text.match(/^## Follow-up tickets\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1] ?? '';

  for (const [name, text] of [['skill', skill], ['worker agent', worker]] as const) {
    describe(name, () => {
      const rule = section(text);

      it('tags a clear follow-up refined, with a Specification', () => {
        expect(rule).toMatch(/implementation clear[^\n]*## 📋 Specification[^\n]*`refined`/i);
        for (const w of ['repo', 'goal', 'requirement', 'acceptance criteria', 'tests']) {
          expect(rule.toLowerCase()).toContain(w);
        }
      });

      it('tags an open decision human-needed, with question and options as a comment', () => {
        expect(rule).toMatch(/decision needed[^\n]*`human-needed`[^\n]*question[^\n]*options[^\n]*comment/i);
      });

      it('never creates one without a tag', () => {
        expect(rule).toMatch(/never without one of (the|these) two tags/i);
        expect(rule).toContain('.claude/kando.json');
      });

      it('inherits the release only when the release could not finish otherwise', () => {
        expect(rule).toMatch(/release[^\n]*only if that release could not be finished without it[^\n]*otherwise (no release|none)/i);
      });
    });
  }

  it('skill rule binds worker and coordinator', () => {
    expect(section(skill)).toMatch(/worker or (you|coordinator)/i);
  });

  it('final summary names the newly created tickets with their tag', () => {
    const summary = finish.slice(finish.indexOf('## Final summary'), finish.indexOf('## Handover block'));
    expect(summary).toMatch(/new tickets[^\n]*(created)[^\n]*`refined`[^\n]*`human-needed`/i);
  });

  it('the repo copies under .claude/ carry the rule too', () => {
    const copy = (p: string) => read(join(__dirname, '..', '.claude', p));
    expect(section(skill)).not.toBe('');
    expect(section(copy('skills/kando-autonomous-loop/SKILL.md')).trim()).toBe(section(skill).trim());
    expect(section(copy('agents/kando-worker.md')).trim()).toBe(section(worker).trim());
  });
});

describe('cut tickets large, split only where necessary (KDO-218, V-230)', () => {
  const root = join(__dirname, '..');
  const refine = read(join(root, 'skills', 'kando-refine', 'SKILL.md'));
  const brainstorm = read(join(root, 'skills', 'kando-brainstorm', 'SKILL.md'));
  const worker = read(join(root, 'agents', 'kando-worker.md'));
  const intro = (text: string) => text.slice(0, text.indexOf('\n## '));
  const decompose = (text: string) =>
    text.match(/^## Decompose[^\n]*\n([\s\S]*?)(?=^## )/m)?.[1] ?? '';

  for (const [name, text] of [['kando-refine', refine], ['kando-brainstorm', brainstorm]] as const) {
    describe(name, () => {
      it('states the default at the top and in the decompose section', () => {
        for (const part of [intro(text), decompose(text)]) {
          expect(part).toMatch(/cut tickets as large as possible/i);
          expect(part).toMatch(/related topics belong in one ticket/i);
          expect(part).toMatch(/only where (it is )?really necessary/i);
          expect(part).toMatch(/loop works through large, coherent stories better/i);
        }
      });

      it('takes one ticket as default and names the reasons that justify a split', () => {
        const rule = decompose(text);
        expect(rule).toMatch(/one ticket is the default/i);
        expect(rule).toMatch(/different repos or (separate )?deliveries/i);
        expect(rule).toMatch(/wait for a decision or (on )?third-party work while the rest/i);
        expect(rule).toMatch(/order is forced[^\n]*ship on its own/i);
      });

      it('no longer accepts the old criteria as a sufficient reason', () => {
        expect(text).not.toMatch(/independently-shippable/i);
        const mentions = text.split('\n').filter((l) => /distinct concerns|sequential phases|too large for one TDD cycle/i.test(l));
        expect(mentions.length).toBeGreaterThan(0);
        for (const line of mentions) expect(line).toMatch(/not, on their own, a reason to split/i);
      });

      it('offers a split only with such a reason, naming the default', () => {
        const rule = decompose(text);
        expect(rule).toMatch(/no such reason[^\n]*do not offer/i);
        expect(rule).toMatch(/one applies[^\n]*one large ticket is the default[^\n]*ask/i);
        expect(rule).toMatch(/only after (approval|the user approves)|until the user approves/i);
      });

      it('has an identical copy under .claude/', () => {
        expect(read(join(root, '.claude', 'skills', name, 'SKILL.md'))).toBe(text);
      });
    });
  }

  it('kando-brainstorm keeps related themes together when judging scope', () => {
    expect(brainstorm).not.toMatch(/too large for a single ticket/i);
    expect(brainstorm).toMatch(/themes that belong together stay one ticket[^\n]*only truly independent/i);
    expect(brainstorm).toMatch(/\*\*Scope check:\*\*[^\n]*truly independent/i);
  });

  for (const [name, text] of [['loop skill', skill], ['worker agent', worker]] as const) {
    it(`${name} bundles related findings into one follow-up ticket`, () => {
      expect(text).toMatch(/related findings of one run share one follow-up[^\n]*not many small ones/i);
      expect(text).toMatch(/`search_tickets`[^\n]*run-id[^\n]*body/i);
    });
  }
});

describe('extending a follow-up ticket is bounded and safe (KDO-218 review)', () => {
  const root = join(__dirname, '..');
  const worker = read(join(root, 'agents', 'kando-worker.md'));
  const flat = (text: string) => text.replace(/\s+/g, ' ');

  it('the worker agent names the exception where it limits updates', () => {
    expect(flat(worker.slice(0, worker.indexOf('## Your contract'))))
      .toMatch(/update and move the one you were given \(one exception: extending a follow-up ticket/i);
  });

  for (const [name, text] of [['loop skill', skill], ['worker agent', worker]] as const) {
    it(`${name} limits which ticket may be extended and keeps its body`, () => {
      expect(text).toMatch(/loop[- ](itself )?created/i);
      expect(text).toMatch(/same tag, repo and release/i);
      expect(text).toMatch(/`get_ticket`[^\n]*(full|whole)[^\n]*body plus the addition/i);
      expect(text).toMatch(/(else|otherwise) create/i);
    });
  }

  it.each(['commands', join('.claude', 'commands')])('%s/kando-brainstorm.md uses the new wording', (dir) => {
    const cmd = read(join(root, dir, 'kando-brainstorm.md'));
    expect(cmd).not.toMatch(/genuinely warranted/i);
    expect(cmd).toMatch(/only where really necessary/i);
  });
});

describe('fewer releases: blocks, culprit removal, CI not started (KDO-220)', () => {
  const root = join(__dirname, '..');
  const blocks = ref('blocks.md');
  const notStarted = ref('ci-not-started.md');
  const worker = read(join(root, 'agents', 'kando-worker.md'));
  const finish = ref('finish.md');

  it('always selects with the running block and keeps it in the run header', () => {
    expect(skill).toMatch(/next_task\([^)]*block/);
    expect(skill).toMatch(/^block TSK/m);
    expect(blocks).toMatch(/one board plus one Kando release/i);
    expect(blocks).toMatch(/without (a )?release[^\n]*own block/i);
    expect(blocks).toMatch(/pending-ship[\s\S]*`release`/);
  });

  it('flushes at block end, at run end, and early only for the two reasons', () => {
    expect(blocks).toMatch(/block end/i);
    expect(blocks).toMatch(/run end[^\n]*(every|any) reason/i);
    expect(blocks).toMatch(/needs-release/);
    expect(blocks).toMatch(/release-now/);
    expect(blocks).toMatch(/mid-container[^\n]*(wait|no early)/i);
    expect(blocks).toMatch(/only (the )?repos with (batch )?commits/i);
  });

  it('drops the flush after every container story and the package judgement', () => {
    const all = [skill, blocks, ref('multi-repo.md'), read(join(root, 'commands', 'kando-loop.md')),
      read(join(root, 'README.md'))].join('\n');
    expect(all).not.toMatch(/meaningful package/i);
    expect(all).not.toMatch(/container story completes|container story ships WHOLE|worth shipping|completed story/i);
    expect(skill).toMatch(/never flush mid-container/i);
  });

  it('worker reports the two early-release reasons', () => {
    expect(worker).toMatch(/needs-release: <sha>/);
    expect(worker).toMatch(/release-now/);
    expect(worker).toMatch(/released — continue/);
  });

  it('red flush: revert the one culprit, redeliver the rest exactly once, else revert all and stop', () => {
    expect(redFlush).toMatch(/clearly (at fault|to blame)/i);
    expect(redFlush).toMatch(/whole story/i);
    expect(redFlush).toMatch(/build on it/i);
    expect(redFlush).toMatch(/exactly once/i);
    expect(redFlush).toMatch(/remove `pending-ship`[^\n]*`human-needed`/);
    expect(redFlush).toMatch(/no clear culprit[^\n]*conflict[^\n]*red again/i);
    expect(redFlush).toMatch(/git revert -m 1/);
  });

  it('waiter exit 4: no fixer, no revert, comment, stop with ci-not-started', () => {
    expect(skill).toMatch(/Waiter exits `4`[^\n]*`ci-not-started\.md`/);
    expect(notStarted).toMatch(/no fixer[^\n]*no revert[^\n]*no (further|other) (release|delivery)/i);
    for (const w of ['repo', 'merge commit', 'run URL', 'reason']) {
      expect(notStarted.toLowerCase()).toContain(w.toLowerCase());
    }
    expect(notStarted).toContain('--reason ci-not-started');
    expect(notStarted).toMatch(/next steps/i);
    expect(finish).toContain('`ci-not-started`');
  });

  it('the next run closes on green, reruns once otherwise, and only reports other pending-ship tickets', () => {
    expect(skill).toMatch(/Before the first `next_task`[^\n]*`ci-not-started\.md`/);
    expect(notStarted).toMatch(/merge commit or a successor/i);
    expect(notStarted).toMatch(/gh run rerun/);
    expect(notStarted).toMatch(/once/i);
    expect(notStarted).toMatch(/before (it|you) starts? (a )?new ticket/i);
    expect(notStarted).toMatch(/without (such a|that) comment[^\n]*report/i);
    expect(notStarted).toMatch(/branch stays/i);
  });

  it('the next-run comment lists every repo of the ticket with all merge shas, or "not merged"', () => {
    expect(notStarted).toMatch(/every repo of (the|that) ticket/i);
    expect(notStarted).toMatch(/every merge (sha|commit) of this flush/i);
    expect(notStarted).toContain('not merged');
    expect(notStarted).toMatch(/newest `ci-not-started` comment counts/i);
    expect(notStarted).toMatch(/only when (all|every)[^\n]*(on `<base>`|merged) and green/i);
  });

  it('never closes reverted or blocked work', () => {
    expect(notStarted).toMatch(/later `shipped` or `blocked` comment/);
    expect(notStarted).toContain('This reverts commit <merge sha>');
    expect(redFlush).toMatch(/as soon as[^\n]*pushed[^\n]*whatever[^\n]*verdict/i);
  });

  it('the next run works in the kept branch and worktree, and a red result only stops', () => {
    expect(notStarted).toMatch(/\.kando-loop\/<old-run-id>\/<repo>/);
    expect(notStarted).toMatch(/Exit `1`[^\n]*no fixer, no revert/i);
  });

  it('needs-release saves the unreviewed commits on a branch before resetting', () => {
    const save = blocks.indexOf('git branch kando-wip/KEY-N HEAD');
    const reset = blocks.indexOf('git reset --keep <base-sha>');
    expect(save).toBeGreaterThan(-1);
    expect(reset).toBeGreaterThan(save);
    expect(blocks).toMatch(/comment[^\n]*kando-wip\/KEY-N|kando-wip\/KEY-N[^\n]*comment/);
    expect(blocks).toMatch(/conflict[^\n]*worker/i);
    expect(blocks).toMatch(/delete[^\n]*only after[^\n]*(cherry-pick)[^\n]*push/i);
  });

  it('covers the rare cases of the review', () => {
    expect(redFlush).toMatch(/already (delivered|shipped) green[^\n]*stay/i);
    expect(skill).toMatch(/without a container[^\n]*right after/i);
    expect(blocks).toMatch(/`blocks: false`[^\n]*one board at a time/i);
  });

  it('the delivery section of this repo no longer forbids batching', () => {
    const claude = read(join(root, 'CLAUDE.md'));
    expect(claude).not.toMatch(/do not batch changes up until a Kando release/i);
    expect(claude).toMatch(/block/i);
  });

  it('the copies under .claude/ are current', () => {
    const copy = (p: string) => read(join(root, '.claude', p));
    for (const f of ['SKILL.md', ...['red-flush', 'async-fallback', 'verify-commands', 'retire-branch', 'multi-repo',
      'wait-mode', 'finish', 'blocks', 'ci-not-started'].map((n) => `${n}.md`)]) {
      expect(copy(`skills/kando-autonomous-loop/${f}`)).toBe(ref(f));
    }
    expect(copy('agents/kando-worker.md')).toBe(worker);
    expect(copy('commands/kando-loop.md')).toBe(read(join(root, 'commands', 'kando-loop.md')));
    expect(copy('hooks/kando-verify-wait.mjs')).toBe(read(join(root, 'assets', 'kando-verify-wait.mjs')));
  });
});
