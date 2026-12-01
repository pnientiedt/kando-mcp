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
    expect(skill).toMatch(/notification (never arrives|is missing|does not arrive)/i);
    expect(skill).toMatch(/commits on the loop branch/i);
  });
});
