import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const skill = readFileSync(
  join(__dirname, '..', 'skills', 'kando-autonomous-loop', 'SKILL.md'),
  'utf8',
);

describe('kando-autonomous-loop branch pruning', () => {
  it('prunes leftovers before cutting the new loop branch', () => {
    const prune = skill.indexOf("git branch --merged <base> --list 'kando-loop/*'");
    const cut = skill.indexOf('git checkout -b kando-loop/<run-id>');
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
    expect(skill).toMatch(/ScheduleWakeup/);
    expect(skill).toMatch(/notification never arrives/i);
    expect(skill).toMatch(/commit alone is never/i);
  });
});

describe('kando-autonomous-loop async fallback evidence', () => {
  it('defines evidence per wait: new comment after dispatch, sha before SendMessage, review pass comment', () => {
    expect(skill).toMatch(/posted after the (dispatch|SendMessage)/i);
    expect(skill).toMatch(/only completion evidence/i);
    expect(skill).toMatch(/commit alone is never (sufficient|evidence)/i);
    expect(skill).not.toMatch(/or a new commit past the sha/i);
    expect(skill).toMatch(/1800/);
    expect(skill).toMatch(/review · pass <round>/);
  });

  it('bounds the fallback and never redispatches', () => {
    expect(skill).toMatch(/after 3 wakes|at most 3 wakes/i);
    expect(skill).toMatch(/human-needed[^.\n]*blocked|blocked[^.\n]*human-needed/i);
    expect(skill).toMatch(/never redispatch/i);
  });

  it('names the armed wake as the only permitted timer and points the fixer dispatch to No silent waits', () => {
    expect(skill).toMatch(/only permitted timer/i);
    expect(skill).toMatch(/where available[^\n]*No silent waits[^\n]*\n?[^\n]*synthetic/i);
  });
});

describe('kando-autonomous-loop async fallback edge cases', () => {
  it('ignores stale wakes and uses ls-remote as push-round evidence', () => {
    expect(skill).toMatch(/stale[^.\n]*ignore it|ignore[^.\n]*stale/i);
    expect(skill).toMatch(/git ls-remote origin kando-loop\/<run-id>/);
    expect(skill).toMatch(/review passed — push the branch[^\n]*(no new `done`|ls-remote)/);
  });
});

describe('kando-autonomous-loop dirty tree message', () => {
  it('names installer files as the cause when they are the only dirt', () => {
    expect(skill).toMatch(/only dirt[^.]*kando-mcp init|kando-mcp init[^.]*only dirt/i);
    expect(skill).toMatch(/chore: kando-mcp installieren|commit them/i);
  });
});

describe('kando-autonomous-loop coordinator model', () => {
  const command = readFileSync(join(__dirname, '..', 'commands', 'kando-loop.md'), 'utf8');
  const readme = readFileSync(join(__dirname, '..', 'README.md'), 'utf8');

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
