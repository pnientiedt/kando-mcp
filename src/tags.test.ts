import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_TAGS, excludeTags, unblockingTags, loadTags } from './tags.js';

describe('central role tags (KDO-180)', () => {
  it('defaults are the suite conventions', () => {
    expect(DEFAULT_TAGS).toEqual({
      refined: 'refined',
      claude: 'claude',
      humanNeeded: 'human-needed',
      pendingShip: 'pending-ship',
    });
  });

  it('derives the exclude and unblocking lists from the roles', () => {
    expect(excludeTags(DEFAULT_TAGS)).toEqual(['human-needed', 'pending-ship']);
    expect(unblockingTags(DEFAULT_TAGS)).toEqual(['pending-ship']);
  });

  it('loadTags reads .claude/kando.json and falls back per key', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-tags-'));
    expect(loadTags(d)).toEqual(DEFAULT_TAGS);
    mkdirSync(join(d, '.claude'));
    writeFileSync(join(d, '.claude', 'kando.json'), JSON.stringify({ version: '1.0.0', tags: { refined: 'ready' } }));
    expect(loadTags(d)).toEqual({ ...DEFAULT_TAGS, refined: 'ready' });
  });

  it('loadTags never throws on a corrupt marker', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-tags-bad-'));
    mkdirSync(join(d, '.claude'));
    writeFileSync(join(d, '.claude', 'kando.json'), '{nope');
    expect(loadTags(d)).toEqual(DEFAULT_TAGS);
  });
});
