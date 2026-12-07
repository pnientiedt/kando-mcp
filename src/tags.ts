import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The role tags of the Kando suite, in ONE place (KDO-180).
 *
 * Kando itself knows no tag names — they arrive as parameters. These are this
 * suite's conventions: `init` writes them into `.claude/kando.json` under `tags`,
 * the server reads them back from there, and the skills/agents read the same file,
 * so a project that renames a role renames it everywhere at once.
 */
export type TagNames = {
  /** a ticket whose spec is agreed — the only kind the loop works */
  refined: string;
  /** a ticket the bot is working */
  claude: string;
  /** a ticket stalled on a human */
  humanNeeded: string;
  /** a ticket finished and parked on the loop branch awaiting a batched deploy */
  pendingShip: string;
};

export const DEFAULT_TAGS: TagNames = {
  refined: 'refined',
  claude: 'claude',
  humanNeeded: 'human-needed',
  pendingShip: 'pending-ship',
};

/** Tags `next_task` must not serve: claimed by a human, or finished and parked. */
export const excludeTags = (t: TagNames): string[] => [t.humanNeeded, t.pendingShip];

/**
 * Tags telling blocker resolution "this ticket no longer blocks its dependents".
 * `pending-ship` yes (finished work); `human-needed` deliberately NOT (a real stall).
 */
export const unblockingTags = (t: TagNames): string[] => [t.pendingShip];

/** The tag names configured in `<dir>/.claude/kando.json`, per-key falling back to the defaults. Never throws. */
export function loadTags(dir: string): TagNames {
  const out = { ...DEFAULT_TAGS };
  try {
    const p = join(dir, '.claude', 'kando.json');
    if (!existsSync(p)) return out;
    const tags = JSON.parse(readFileSync(p, 'utf8'))?.tags;
    if (tags && typeof tags === 'object') {
      for (const k of Object.keys(out) as Array<keyof TagNames>) {
        if (typeof tags[k] === 'string' && tags[k].trim()) out[k] = tags[k].trim();
      }
    }
  } catch {
    /* corrupt marker → defaults */
  }
  return out;
}
