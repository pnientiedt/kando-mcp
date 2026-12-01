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
