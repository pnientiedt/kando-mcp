import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mergeMcpJson,
  ensureGitignore,
  removeGitignoreLine,
  enableMcpServer,
  ensureWorkflowHook,
  ensureToolPermissions,
  LOOP_TOOL_PERMISSIONS,
  findOutdatedPlanRules,
  ensureLoopAuthorization,
  relTargets,
  mcpServerEntry,
  cleanupLegacy,
  gitWorkTreeRoot,
  detectRepos,
  init,
  readInstalledVersion,
  compareVersions,
  writeTracked,
  formatInitReport,
  type InitReport,
} from './init.js';
import { parseInitArgs } from './cli.js';
import { statSync, readdirSync } from 'node:fs';

describe('mcpServerEntry (KDO-180: fixed version)', () => {
  it('pins kando-mcp@<version> so server and skills update together', () => {
    expect(mcpServerEntry('0.18.0')).toEqual({ command: 'npx', args: ['-y', 'kando-mcp@0.18.0', 'serve'] });
  });
  it('stays unpinned without a version', () => {
    expect(mcpServerEntry()).toEqual({ command: 'npx', args: ['-y', 'kando-mcp', 'serve'] });
  });
});

// KDO-191: `.mcp.json` is committed and shared between macOS, WSL and Windows.
describe('init: platform-neutral .mcp.json (KDO-191)', () => {
  const onPlatform = <T>(platform: NodeJS.Platform, fn: () => T): T => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...original, value: platform });
    try {
      return fn();
    } finally {
      Object.defineProperty(process, 'platform', original);
    }
  };
  const t = () => mkdtempSync(join(tmpdir(), 'kando-init191-'));
  const server = (d: string) => JSON.parse(readFileSync(join(d, '.mcp.json'), 'utf8')).mcpServers.kando;
  const neutral = { command: 'npx', args: ['-y', `kando-mcp@${CUR}`, 'serve'] };

  it('writes plain npx on windows, never cmd', () => {
    const d = t();
    onPlatform('win32', () => init(d));
    expect(server(d)).toEqual(neutral);
  });

  for (const platform of ['win32', 'darwin', 'linux'] as const) {
    it(`replaces a cmd /c npx entry on ${platform}, idempotently`, () => {
      const d = t();
      const file = join(d, '.mcp.json');
      const old = { command: 'cmd', args: ['/c', 'npx', '-y', `kando-mcp@${CUR}`, 'serve'] };
      writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: 'x' }, kando: old } }));
      onPlatform(platform, () => init(d));
      expect(server(d)).toEqual(neutral);
      const text = readFileSync(file, 'utf8');
      expect(JSON.parse(text).mcpServers.other).toEqual({ command: 'x' });
      onPlatform(platform, () => init(d));
      expect(readFileSync(file, 'utf8')).toBe(text);
    });
  }
});

describe('ensureToolPermissions', () => {
  it('adds the given tools to permissions.allow', () => {
    const out = ensureToolPermissions({}, ['mcp__kando__get_ticket', 'mcp__kando__move_ticket']);
    expect(out.permissions.allow).toEqual(['mcp__kando__get_ticket', 'mcp__kando__move_ticket']);
  });

  it('preserves unrelated entries already in the allow list', () => {
    const out = ensureToolPermissions(
      { permissions: { allow: ['Bash(npm test)'], deny: ['Bash(rm:*)'] } },
      ['mcp__kando__get_ticket'],
    );
    expect(out.permissions.allow).toEqual(['Bash(npm test)', 'mcp__kando__get_ticket']);
    expect(out.permissions.deny).toEqual(['Bash(rm:*)']);
  });

  it('is idempotent', () => {
    const once = ensureToolPermissions({}, ['mcp__kando__get_ticket']);
    expect(ensureToolPermissions(once, ['mcp__kando__get_ticket'])).toEqual(once);
  });

  it('never pre-grants a destructive tool', () => {
    // The loop runs unattended with standing push authorization. Granting these by
    // default would put a permanent delete one stray instruction away. The comment
    // pair is here for a second reason: the record of what was planned and what a
    // reviewer found is append-only, so nothing in the loop may rewrite it.
    for (const forbidden of [
      'delete_ticket',
      'delete_tag',
      'delete_release',
      'archive_ticket',
      'delete_comment',
      'edit_comment',
    ]) {
      expect(LOOP_TOOL_PERMISSIONS).not.toContain(`mcp__kando__${forbidden}`);
    }
  });

  it('pre-grants the comment tools every ticket goes through', () => {
    // Worker writes `plan` and `done`, reviewer writes `review · pass N`, both read
    // the thread back. A prompt on the first comment is a silent wait in an
    // unattended run — the exact failure the pre-grant list exists to remove.
    expect(LOOP_TOOL_PERMISSIONS).toContain('mcp__kando__add_comment');
    expect(LOOP_TOOL_PERMISSIONS).toContain('mcp__kando__list_comments');
  });
});

describe('ensureLoopAuthorization', () => {
  it('appends the authorization section to an existing CLAUDE.md', () => {
    const out = ensureLoopAuthorization('# My Project\n\nSome rules.\n');
    expect(out).toContain('# My Project');
    expect(out).toContain('Kando autonomous loop — deploy authorization');
    expect(out).toMatch(/spawns worker and reviewer subagents/);
  });
  it('is idempotent', () => {
    const once = ensureLoopAuthorization('# P\n');
    expect(ensureLoopAuthorization(once)).toBe(once);
  });
  it('creates content when there is no CLAUDE.md yet', () => {
    const out = ensureLoopAuthorization('');
    expect(out.startsWith('## Kando')).toBe(true);
  });

  it('replaces a stale block rather than leaving it', () => {
    // A repo installed before batched deploys carries the old wording. Re-running
    // init must refresh it, or the repo authorizes something the loop no longer does.
    const stale =
      '# P\n\n## Kando autonomous loop — deploy authorization\n\nOld wording: subagents push to `main`.\n';
    const out = ensureLoopAuthorization(stale);
    expect(out).toContain('# P');
    expect(out).not.toContain('Old wording');
    expect(out).toContain('kando-loop/*');
    expect((out.match(/## Kando autonomous loop — deploy authorization/g) ?? []).length).toBe(1);
  });

  it('preserves sections that follow the block when replacing', () => {
    const stale =
      '# P\n\n## Kando autonomous loop — deploy authorization\n\nOld wording.\n\n## My own rules\n\nKeep me.\n';
    const out = ensureLoopAuthorization(stale);
    expect(out).toContain('## My own rules');
    expect(out).toContain('Keep me.');
    expect(out).not.toContain('Old wording');
  });

  it('says the coordinator owns the base branch and workers stay on the loop branch', () => {
    const out = ensureLoopAuthorization('');
    expect(out).toContain('kando-loop/*');
    expect(out).toMatch(/coordinator, not a worker, is what touches/);
  });

  it('names the base branch generically, not `main`', () => {
    // A repo that ships from `master` gets this block too. Authorizing a merge to
    // `main` by name reads as "not my branch" there — the loop then stops to ask.
    const out = ensureLoopAuthorization('');
    expect(out).toContain('base branch');
    expect(out).not.toMatch(/merge that branch to `main`/);
  });
});

describe('relTargets', () => {
  it('lists skill + command destination paths', () => {
    const out = relTargets(['kando/SKILL.md'], ['kando-loop.md']);
    expect(out.skills).toEqual(['.claude/skills/kando/SKILL.md']);
    expect(out.commands).toEqual(['.claude/commands/kando-loop.md']);
  });
  it('lists agent destination paths', () => {
    const out = relTargets(['kando/SKILL.md'], ['kando-loop.md'], ['kando-reviewer.md']);
    expect(out.agents).toEqual(['.claude/agents/kando-reviewer.md']);
  });
  it('defaults agents to empty when none are given', () => {
    expect(relTargets(['kando/SKILL.md'], ['kando-loop.md']).agents).toEqual([]);
  });
});

describe('mergeMcpJson', () => {
  it('adds the kando server, preserving others', () => {
    const out = mergeMcpJson({ mcpServers: { other: { command: 'x' } } }, mcpServerEntry());
    expect(out.mcpServers.other).toEqual({ command: 'x' });
    expect(out.mcpServers.kando).toEqual({ command: 'npx', args: ['-y', 'kando-mcp', 'serve'] });
  });
  it('creates the structure when none exists', () => {
    const out = mergeMcpJson(null, { command: 'npx', args: ['a'] });
    expect(out.mcpServers.kando.args).toEqual(['a']);
  });
});

describe('ensureGitignore / removeGitignoreLine', () => {
  it('appends once and is idempotent', () => {
    expect(ensureGitignore('node_modules\n', '.claude/settings.local.json')).toBe(
      'node_modules\n.claude/settings.local.json\n',
    );
    expect(ensureGitignore('a\n.claude/settings.local.json\n', '.claude/settings.local.json')).toBe(
      'a\n.claude/settings.local.json\n',
    );
  });
  it('removes an exact-match line, keeps others', () => {
    expect(removeGitignoreLine('node_modules\n.kando/\ndist\n', '.kando/')).toBe('node_modules\ndist\n');
  });
});

describe('enableMcpServer', () => {
  it('approves the server when no settings exist', () => {
    expect(enableMcpServer(null, 'kando')).toEqual({ enabledMcpjsonServers: ['kando'] });
  });
  it('dedups and un-disables', () => {
    const out = enableMcpServer({ disabledMcpjsonServers: ['kando', 'other'] }, 'kando');
    expect(out.enabledMcpjsonServers).toEqual(['kando']);
    expect(out.disabledMcpjsonServers).toEqual(['other']);
  });
});

describe('ensureWorkflowHook', () => {
  const cmd = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/kando-workflow.mjs"';
  const cmds = (out: any) =>
    out.hooks.UserPromptSubmit.flatMap((e: any) => e.hooks.map((h: any) => h.command));

  it('adds a UserPromptSubmit command hook when none exists', () => {
    const out = ensureWorkflowHook(null, cmd);
    expect(out.hooks.UserPromptSubmit).toEqual([{ hooks: [{ type: 'command', command: cmd }] }]);
  });
  it('migrates the OLD bash .sh hook to the new .mjs command (no duplicate)', () => {
    const stale = {
      hooks: {
        UserPromptSubmit: [
          { hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.kando/hooks/kando-workflow.sh"' }] },
        ],
      },
    };
    expect(cmds(ensureWorkflowHook(stale, cmd))).toEqual([cmd]);
  });
  it('preserves non-Kando hooks', () => {
    const existing = {
      hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'x' }] }] },
    };
    const out = ensureWorkflowHook(existing, cmd);
    expect(out.hooks.PostToolUse).toEqual(existing.hooks.PostToolUse);
    expect(out.hooks.UserPromptSubmit[0].hooks[0].command).toBe(cmd);
  });
});

describe('init (integration)', () => {
  it('wires .mcp.json, skills/commands, the Node hook, settings, CLAUDE.md, gitignore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-init-'));
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), '# Repo\n');
    init(dir);

    const mcp = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8'));
    expect(mcp.mcpServers.kando).toEqual(mcpServerEntry(CUR));

    expect(existsSync(join(dir, '.claude', 'skills', 'kando', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'agents', 'kando-reviewer.md'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'agents', 'kando-worker.md'))).toBe(true);
    const written = JSON.parse(readFileSync(join(dir, '.claude', 'settings.local.json'), 'utf8'));
    expect(written.permissions.allow).toContain('mcp__kando__update_ticket');
    expect(written.permissions.allow).not.toContain('mcp__kando__delete_ticket');
    expect(existsSync(join(dir, '.claude', 'commands', 'kando-loop.md'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'hooks', 'kando-workflow.mjs'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'hooks', 'kando-verify-wait.mjs'))).toBe(true);

    const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));
    expect(settings.enabledMcpjsonServers).toContain('kando');
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toContain('kando-workflow.mjs');
    expect(written.enabledMcpjsonServers).toBeUndefined();
    expect(written.hooks).toBeUndefined();

    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toContain('deploy authorization');
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toContain('.claude/settings.local.json');
  });

  it('installs into a plain directory with no git anywhere above it', () => {
    // A Claude project dir is wherever you run the agent. Git is a `/kando-loop`
    // requirement, not an install-time one, and the server never shells out to it.
    const dir = mkdtempSync(join(tmpdir(), 'kando-init-nogit-'));
    init(dir);

    expect(existsSync(join(dir, '.mcp.json'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'skills', 'kando', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'settings.local.json'))).toBe(true);
    expect(existsSync(join(dir, '.claude', 'settings.json'))).toBe(true);
    // Nothing to ignore when nothing tracks the directory.
    expect(existsSync(join(dir, '.gitignore'))).toBe(false);
  });

  it('installs into a subdirectory of a git repo (monorepo package)', () => {
    const root = mkdtempSync(join(tmpdir(), 'kando-init-mono-'));
    mkdirSync(join(root, '.git'), { recursive: true });
    const pkg = join(root, 'packages', 'api');
    mkdirSync(pkg, { recursive: true });

    init(pkg);

    expect(existsSync(join(pkg, '.claude', 'skills', 'kando', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(pkg, '.mcp.json'))).toBe(true);
    // The entry goes in the package's OWN .gitignore: `.claude/settings.local.json`
    // is an anchored pattern, so from the repo root it would not match here.
    expect(readFileSync(join(pkg, '.gitignore'), 'utf8')).toContain('.claude/settings.local.json');
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
    // The install is scoped to the package, never scattered up to the repo root.
    expect(existsSync(join(root, '.claude'))).toBe(false);
    expect(existsSync(join(root, '.mcp.json'))).toBe(false);
  });

  it('throws a clear error when the target directory does not exist', () => {
    const missing = join(mkdtempSync(join(tmpdir(), 'kando-init-gone-')), 'nope');
    expect(() => init(missing)).toThrow(/does not exist/);
  });
});

describe('gitWorkTreeRoot', () => {
  it('finds the root from a nested subdirectory', () => {
    const root = mkdtempSync(join(tmpdir(), 'kando-wt-'));
    mkdirSync(join(root, '.git'), { recursive: true });
    const deep = join(root, 'a', 'b', 'c');
    mkdirSync(deep, { recursive: true });
    expect(gitWorkTreeRoot(deep)).toBe(root);
  });

  it('accepts a .git FILE — a worktree or submodule checkout', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-wt-file-'));
    writeFileSync(join(dir, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n');
    expect(gitWorkTreeRoot(dir)).toBe(dir);
  });

  it('returns null when no ancestor is a work tree', () => {
    expect(gitWorkTreeRoot(mkdtempSync(join(tmpdir(), 'kando-wt-none-')))).toBe(null);
  });
});

describe('cleanupLegacy', () => {
  it('removes legacy .kando credential + bundle + bash-hook artifacts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-cleanup-'));
    mkdirSync(join(dir, '.kando', 'mcp'), { recursive: true });
    mkdirSync(join(dir, '.kando', 'hooks'), { recursive: true });
    writeFileSync(join(dir, '.kando', '.env'), 'KANDO_BOT_PASSWORD=secret');
    writeFileSync(join(dir, '.kando', '.env.example'), 'x');
    writeFileSync(join(dir, '.kando', 'mcp', 'server.mjs'), 'x');
    writeFileSync(join(dir, '.kando', 'hooks', 'kando-workflow.sh'), 'x');
    writeFileSync(join(dir, '.gitignore'), '.kando/.env\nnode_modules/\n');

    const removed = cleanupLegacy(dir);

    expect(existsSync(join(dir, '.kando'))).toBe(false);
    expect(removed).toContain('.kando/.env');
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).not.toContain('.kando/.env');
  });

  it('is a no-op when there is no .kando/', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-cleanup-none-'));
    expect(cleanupLegacy(dir)).toEqual([]);
  });
});

const CUR = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version as string;
const tmp = (n: string) => mkdtempSync(join(tmpdir(), `kando-${n}-`));
const setMarker = (dir: string, v: unknown) => {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'kando.json'), typeof v === 'string' ? v : JSON.stringify(v));
};
function listAll(dir: string, base = dir): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) Object.assign(out, listAll(p, base));
    else out[p.slice(base.length)] = readFileSync(p, 'utf8');
  }
  return out;
}

describe('compareVersions', () => {
  it('compares numerically', () => {
    expect(compareVersions('0.14.10', '0.14.9')).toBeGreaterThan(0);
    expect(compareVersions('0.14.9', '0.14.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('99.0.0', '0.14.3')).toBeGreaterThan(0);
  });
});

describe('readInstalledVersion', () => {
  it('fresh when nothing is there', () => {
    expect(readInstalledVersion(tmp('rv-fresh'))).toEqual({ kind: 'fresh' });
  });
  it('installed when the marker is readable', () => {
    const d = tmp('rv-inst');
    setMarker(d, { version: '0.14.1' });
    expect(readInstalledVersion(d)).toEqual({ kind: 'installed', version: '0.14.1' });
  });
  it('legacy when .mcp.json has a kando server and no marker', () => {
    const d = tmp('rv-mcp');
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { kando: {} } }));
    expect(readInstalledVersion(d)).toEqual({ kind: 'legacy' });
  });
  it('legacy when only .claude/skills/kando/ exists', () => {
    const d = tmp('rv-skill');
    mkdirSync(join(d, '.claude', 'skills', 'kando'), { recursive: true });
    expect(readInstalledVersion(d)).toEqual({ kind: 'legacy' });
  });
  it('fresh when .mcp.json has other servers only', () => {
    const d = tmp('rv-other');
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { other: {} } }));
    expect(readInstalledVersion(d)).toEqual({ kind: 'fresh' });
  });
  it.each([['not json {'], [JSON.stringify({})], [JSON.stringify({ version: 'latest' })], [JSON.stringify({ version: '1.2' })]])(
    'legacy (never a crash) for a bad marker %s',
    (raw) => {
      const d = tmp('rv-bad');
      setMarker(d, raw);
      expect(readInstalledVersion(d)).toEqual({ kind: 'legacy' });
    },
  );
});

describe('writeTracked', () => {
  it('added / updated / unchanged, and does not write when unchanged', () => {
    const d = tmp('wt');
    const f = join(d, 'sub', 'a.txt');
    expect(writeTracked(f, 'one')).toBe('added');
    const m = statSync(f).mtimeMs;
    expect(writeTracked(f, 'one')).toBe('unchanged');
    expect(statSync(f).mtimeMs).toBe(m);
    expect(writeTracked(f, 'two')).toBe('updated');
    expect(readFileSync(f, 'utf8')).toBe('two');
  });
});

describe('init report + scenarios', () => {
  it('fresh install: adds everything and writes the marker', () => {
    const d = tmp('sc-fresh');
    const r = init(d);
    expect(r.previous).toEqual({ kind: 'fresh' });
    expect(r.current).toBe(CUR);
    expect(r.changes.length).toBeGreaterThan(0);
    expect(r.changes.every((c) => c.status === 'added')).toBe(true);
    expect(r.changes.map((c) => c.path)).toContain('.claude/kando.json');
    expect(JSON.parse(readFileSync(join(d, '.claude', 'kando.json'), 'utf8'))).toEqual({
      version: CUR,
      tags: { refined: 'refined', claude: 'claude', humanNeeded: 'human-needed', pendingShip: 'pending-ship' },
    });
    expect(formatInitReport(r, { verbose: false })).toContain(`Fresh install: v${CUR}`);
  });

  it('second init: all unchanged, no mtime changes', async () => {
    const d = tmp('sc-again');
    init(d);
    const before = Object.fromEntries(Object.keys(listAll(d)).map((k) => [k, statSync(join(d, k)).mtimeMs]));
    await new Promise((r) => setTimeout(r, 20));
    const r = init(d);
    expect(r.previous).toEqual({ kind: 'installed', version: CUR });
    expect(r.changes.every((c) => c.status === 'unchanged')).toBe(true);
    for (const k of Object.keys(before)) expect(statSync(join(d, k)).mtimeMs).toBe(before[k]);
    const out = formatInitReport(r, { verbose: false });
    expect(out).toContain(`Reinstall: v${CUR} (already current)`);
    expect(out).toContain('Already up to date — nothing changed.');
  });

  it('legacy install (kando in .mcp.json, no marker): unknown version update, marker created', () => {
    const d = tmp('sc-legacy');
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { kando: { command: 'x' } } }));
    const r = init(d);
    expect(formatInitReport(r, { verbose: false })).toContain(`Update: unknown version → v${CUR}`);
    expect(existsSync(join(d, '.claude', 'kando.json'))).toBe(true);
  });

  it('older marker + locally edited skill file: update, file updated, marker bumped', () => {
    const d = tmp('sc-old');
    init(d);
    setMarker(d, { version: '0.0.1' });
    writeFileSync(join(d, '.claude', 'skills', 'kando', 'SKILL.md'), 'edited');
    const r = init(d);
    expect(r.changes).toContainEqual({ path: '.claude/skills/kando/SKILL.md', status: 'updated' });
    expect(formatInitReport(r, { verbose: false })).toContain(`Update: v0.0.1 → v${CUR}`);
    expect(JSON.parse(readFileSync(join(d, '.claude', 'kando.json'), 'utf8')).version).toBe(CUR);
  });

  it('newer marker without force: throws and touches nothing (even legacy cleanup)', () => {
    const d = tmp('sc-down');
    setMarker(d, { version: '99.0.0' });
    mkdirSync(join(d, '.kando'), { recursive: true });
    writeFileSync(join(d, '.kando', '.env'), 'secret');
    const snap = listAll(d);
    expect(() => init(d)).toThrow(
      `Installed kando v99.0.0 is newer than this init (v${CUR}) — likely a stale npx cache. Try: npx kando-mcp@latest init. To downgrade anyway, re-run with --force.`,
    );
    expect(listAll(d)).toEqual(snap);
  });

  it('newer marker with force: runs as a labelled downgrade', () => {
    const d = tmp('sc-force');
    setMarker(d, { version: '99.0.0' });
    const r = init(d, { force: true });
    expect(formatInitReport(r, { verbose: false })).toContain(`Downgrade: v99.0.0 → v${CUR} (--force)`);
    expect(JSON.parse(readFileSync(join(d, '.claude', 'kando.json'), 'utf8')).version).toBe(CUR);
  });

  it('reports legacy cleanup as removed', () => {
    const d = tmp('sc-rm');
    mkdirSync(join(d, '.kando'), { recursive: true });
    writeFileSync(join(d, '.kando', '.env'), 'secret');
    const r = init(d);
    expect(r.changes).toContainEqual({ path: '.kando/.env', status: 'removed' });
    expect(formatInitReport(r, { verbose: false })).toContain('  removed    .kando/.env (legacy)');
  });
});

describe('formatInitReport commit hint', () => {
  const rep = (over: Partial<InitReport>): InitReport => ({
    previous: { kind: 'fresh' },
    current: '1.2.3',
    target: '/abs/t',
    changes: [{ path: 'a', status: 'added' }],
    inGitRepo: true,
    ...over,
  });
  it('tells the user to commit before /kando-loop and to check origin', () => {
    const out = formatInitReport(rep({}), { verbose: false });
    expect(out).toContain('Commit these files before running /kando-loop');
    expect(out).toContain('git push -u origin <base>');
    expect(out).toContain('git remote set-head origin -a');
  });
  it('no hint when nothing changed or outside git', () => {
    expect(formatInitReport(rep({ changes: [{ path: 'a', status: 'unchanged' }] }), { verbose: false })).not.toContain('/kando-loop');
    expect(formatInitReport(rep({ inGitRepo: false }), { verbose: false })).not.toContain('/kando-loop');
  });
  it('init reports inGitRepo', () => {
    const d = tmp('sc-git');
    expect(init(d).inGitRepo).toBe(false);
    const g = tmp('sc-git2');
    mkdirSync(join(g, '.git'));
    expect(init(g).inGitRepo).toBe(true);
  });
});

describe('formatInitReport', () => {
  const base = (over: Partial<InitReport>): InitReport => ({
    previous: { kind: 'fresh' },
    current: '1.2.3',
    target: '/abs/t',
    changes: [],
    ...over,
  });
  it('header line', () => {
    expect(formatInitReport(base({}), { verbose: false }).split('\n')[0]).toBe('kando-mcp init v1.2.3 → /abs/t');
  });
  it('all five line-2 variants', () => {
    const l2 = (p: InitReport['previous']) => formatInitReport(base({ previous: p }), { verbose: false }).split('\n')[1];
    expect(l2({ kind: 'fresh' })).toBe('Fresh install: v1.2.3');
    expect(l2({ kind: 'installed', version: '1.0.0' })).toBe('Update: v1.0.0 → v1.2.3');
    expect(l2({ kind: 'legacy' })).toBe('Update: unknown version → v1.2.3');
    expect(l2({ kind: 'installed', version: '1.2.3' })).toBe('Reinstall: v1.2.3 (already current)');
    expect(l2({ kind: 'installed', version: '2.0.0' })).toBe('Downgrade: v2.0.0 → v1.2.3 (--force)');
  });
  const changes = [
    { path: 'a', status: 'added' as const },
    { path: 'b', status: 'updated' as const },
    { path: 'c', status: 'removed' as const },
    { path: 'd', status: 'unchanged' as const },
    { path: 'e', status: 'unchanged' as const },
  ];
  it('per-file lines and unchanged count', () => {
    const out = formatInitReport(base({ previous: { kind: 'legacy' }, changes }), { verbose: false });
    expect(out).toContain('  added      a');
    expect(out).toContain('  updated    b');
    expect(out).toContain('  removed    c (legacy)');
    expect(out).toContain('  unchanged  2 files');
    expect(out).not.toContain('  unchanged  d');
    expect(out.trimEnd().split('\n').pop()).toBe('✓ Restart Claude Code to pick up the changes.');
  });
  it('verbose lists unchanged files', () => {
    const out = formatInitReport(base({ changes }), { verbose: true });
    expect(out).toContain('  unchanged  d');
    expect(out).toContain('  unchanged  e');
    expect(out).not.toContain('unchanged  2 files');
  });
  it('up-to-date final line; fresh adds the login hint', () => {
    const same = formatInitReport(
      base({ previous: { kind: 'installed', version: '1.2.3' }, changes: [{ path: 'd', status: 'unchanged' }] }),
      { verbose: false },
    );
    expect(same.trimEnd().split('\n').pop()).toBe('✓ Already up to date — nothing changed.');
    const fresh = formatInitReport(base({ changes: [{ path: 'a', status: 'added' }] }), { verbose: false });
    expect(fresh).toContain('Then run `kando-mcp login` if you have not.');
  });
});

describe('parseInitArgs', () => {
  it('flags in any position, dir is first non-flag', () => {
    expect(parseInitArgs([])).toEqual({ dir: '.', force: false, verbose: false });
    expect(parseInitArgs(['--force', 'x', '--verbose'])).toEqual({ dir: 'x', force: true, verbose: true });
    expect(parseInitArgs(['x', '--verbose'])).toEqual({ dir: 'x', force: false, verbose: true });
  });
});


describe('init for a project folder (KDO-180)', () => {
  const tmp2 = (n: string) => mkdtempSync(join(tmpdir(), `kando-init-${n}-`));

  it('pins the running version in .mcp.json', () => {
    const d = tmp2('pin');
    init(d);
    const mcp = JSON.parse(readFileSync(join(d, '.mcp.json'), 'utf8'));
    expect(mcp.mcpServers.kando.args).toContain(`kando-mcp@${CUR}`);
    expect(mcp.mcpServers.kando.args).not.toContain('kando-mcp');
  });

  it('keeps tag names a human already customized in .claude/kando.json', () => {
    const d = tmp2('tags');
    mkdirSync(join(d, '.claude'), { recursive: true });
    writeFileSync(join(d, '.claude', 'kando.json'), JSON.stringify({ version: '0.0.1', tags: { refined: 'ready' } }));
    init(d);
    const m = JSON.parse(readFileSync(join(d, '.claude', 'kando.json'), 'utf8'));
    expect(m.version).toBe(CUR);
    expect(m.tags).toEqual({
      refined: 'ready',
      claude: 'claude',
      humanNeeded: 'human-needed',
      pendingShip: 'pending-ship',
    });
  });

  it('a folder without its own .git words the loop authorization for "the repos of this project"', () => {
    const d = tmp2('proj');
    mkdirSync(join(d, 'app', '.git'), { recursive: true });
    init(d);
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('the repos of this project');
    expect(md).toContain('Kando autonomous loop — deploy authorization');
    expect(existsSync(join(d, '.gitignore'))).toBe(false);
    // no per-repo delivery stub in a plain project folder
    expect(md).not.toContain('Kando loop — delivery');
  });

  it('a repo keeps the single-repo wording and gets a delivery-section stub it never overwrites', () => {
    const d = tmp2('repo');
    mkdirSync(join(d, '.git'), { recursive: true });
    init(d);
    let md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).toContain("this repo's base branch");
    expect(md).not.toContain('the repos of this project');
    expect(md).toContain('## Kando loop — delivery');
    md = md.replace('## Kando loop — delivery', '## Kando loop — delivery\n\nMy own: tag a release.');
    writeFileSync(join(d, 'CLAUDE.md'), md);
    init(d);
    expect(readFileSync(join(d, 'CLAUDE.md'), 'utf8')).toContain('My own: tag a release.');
  });

  it('pre-grants loop_preview', () => {
    expect(LOOP_TOOL_PERMISSIONS).toContain('mcp__kando__loop_preview');
  });
});

describe('ensureLoopAuthorization — project wording', () => {
  it('names the repos of this project when asked', () => {
    const out = ensureLoopAuthorization('', { project: true });
    expect(out).toContain('the repos of this project');
    expect(out).toContain('kando-loop/*');
    expect(out).toMatch(/coordinator, not a worker, is what touches/);
  });
  it('is idempotent in both variants and switches variant in place', () => {
    const a = ensureLoopAuthorization('# P\n', { project: true });
    expect(ensureLoopAuthorization(a, { project: true })).toBe(a);
    const b = ensureLoopAuthorization(a);
    expect(b).not.toContain('the repos of this project');
    expect((b.match(/deploy authorization/g) ?? []).length).toBe(1);
  });
});


describe('detectRepos (KDO-181)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-detect-${n}-`));
  it('project folder without .git and two sub-repos: project mode, no project repo', () => {
    const d = t('nogit');
    mkdirSync(join(d, 'a', '.git'), { recursive: true });
    mkdirSync(join(d, 'b', '.git'), { recursive: true });
    mkdirSync(join(d, 'docs'));
    expect(detectRepos(d)).toEqual({ ownRepo: false, subRepos: ['a', 'b'], project: true });
  });
  it('project folder with a .git directory and sub-repos: project mode WITH project repo', () => {
    const d = t('git');
    mkdirSync(join(d, '.git'));
    mkdirSync(join(d, 'a', '.git'), { recursive: true });
    expect(detectRepos(d)).toEqual({ ownRepo: true, subRepos: ['a'], project: true });
  });
  it('a worktree (.git file) with sub-repos: project mode with project repo', () => {
    const d = t('wt');
    writeFileSync(join(d, '.git'), 'gitdir: /x/.git/worktrees/y\n');
    mkdirSync(join(d, 'a'), { recursive: true });
    writeFileSync(join(d, 'a', '.git'), 'gitdir: /x/.git/worktrees/z\n');
    expect(detectRepos(d)).toEqual({ ownRepo: true, subRepos: ['a'], project: true });
  });
  it('a submodule from .gitmodules is not a repo of the list and triggers no project mode', () => {
    const d = t('sub');
    mkdirSync(join(d, '.git'));
    mkdirSync(join(d, 'vendor', 'lib'), { recursive: true });
    writeFileSync(join(d, 'vendor', 'lib', '.git'), 'gitdir: ../../.git/modules/lib\n');
    mkdirSync(join(d, 'sm'));
    writeFileSync(join(d, 'sm', '.git'), 'gitdir: ../.git/modules/sm\n');
    writeFileSync(join(d, '.gitmodules'), '[submodule "sm"]\n\tpath = sm\n\turl = x\n[submodule "lib"]\n\tpath = vendor/lib\n\turl = x\n');
    expect(detectRepos(d)).toEqual({ ownRepo: true, subRepos: [], project: false });
  });
  it('a folder below a repo without sub-repos behaves as today and never walks up', () => {
    const root = t('up');
    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'pkg'));
    expect(detectRepos(join(root, 'pkg'))).toEqual({ ownRepo: false, subRepos: [], project: false });
  });
  it('a plain repo is not project mode', () => {
    const d = t('plain');
    mkdirSync(join(d, '.git'));
    expect(detectRepos(d)).toEqual({ ownRepo: true, subRepos: [], project: false });
  });
});

describe('init in a project folder with its own .git (KDO-181)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-initp-${n}-`));
  const tree = (d: string): string[] =>
    readdirSync(d, { recursive: true, withFileTypes: false }).map(String).sort();
  it('project wording, no delivery section, sub-repos untouched, report lists them', () => {
    const d = t('a');
    mkdirSync(join(d, '.git'));
    mkdirSync(join(d, 'app', '.git'), { recursive: true });
    mkdirSync(join(d, 'api', '.git'), { recursive: true });
    mkdirSync(join(d, 'api', '.claude'));
    writeFileSync(join(d, 'api', '.claude', 'kando.json'), JSON.stringify({ version: '0.16.0' }));
    const before = { app: tree(join(d, 'app')), api: tree(join(d, 'api')) };
    const report = init(d);
    // KDO-186: the ONLY thing written into a sub-repo is its CLAUDE.md delivery stub
    for (const r of ['app', 'api']) expect(existsSync(join(d, r, 'CLAUDE.md'))).toBe(true);
    for (const r of ['app', 'api']) before[r as 'app' | 'api'] = [...before[r as 'app' | 'api'], 'CLAUDE.md'].sort();
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('the repos of this project');
    expect(md).not.toContain('Kando loop — delivery');
    expect({ app: tree(join(d, 'app')), api: tree(join(d, 'api')) }).toEqual(before);
    const out = formatInitReport(report, { verbose: false });
    expect(out).toContain('api (kando v0.16.0)');
    expect(out).toContain('app (not installed)');
    expect(out).toMatch(/run `?kando-mcp init`? in (each|those)/i);
  });
});

describe('init delivery stub in every repo of a project folder (KDO-186)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-initq-${n}-`));
  it('each sub-repo gets the delivery stub unless it has the section; own text is never touched', () => {
    const d = t('a');
    mkdirSync(join(d, '.git'));
    mkdirSync(join(d, 'app', '.git'), { recursive: true });
    mkdirSync(join(d, 'api', '.git'), { recursive: true });
    const own = '# api\n\n## Kando loop — delivery\n\nNothing to deliver.\n';
    writeFileSync(join(d, 'api', 'CLAUDE.md'), own);
    writeFileSync(join(d, 'app', 'CLAUDE.md'), '# app\n\n## Releasing\n\nTag it.\n');
    const report = init(d);
    const app = readFileSync(join(d, 'app', 'CLAUDE.md'), 'utf8');
    expect(app).toContain('## Kando loop — delivery');
    expect(app).toContain('delivery-unfilled');
    expect(app).toContain('Releasing');
    expect(readFileSync(join(d, 'api', 'CLAUDE.md'), 'utf8')).toBe(own);
    // the project repo itself still gets none, and no loop-auth block lands in a sub-repo
    const root = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(root).not.toContain('Kando loop — delivery');
    expect(app).not.toContain('deploy authorization');
    expect(report.changes.map((c) => c.path)).toContain('app/CLAUDE.md');
    expect(formatInitReport(report, { verbose: false })).toMatch(/Delivery:[^\n]*app/);
    // idempotent
    init(d);
    expect(readFileSync(join(d, 'app', 'CLAUDE.md'), 'utf8')).toBe(app);
  });
  it('a sub-repo without CLAUDE.md gets one holding just the stub', () => {
    const d = t('b');
    mkdirSync(join(d, 'lib', '.git'), { recursive: true });
    init(d);
    expect(readFileSync(join(d, 'lib', 'CLAUDE.md'), 'utf8')).toContain('## Kando loop — delivery');
  });
});

describe('init delivery stub in a single repo (KDO-181)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-initd-${n}-`));
  it('a plain repo with only init\'s own sections gets the plain stub and no "please check"', () => {
    const d = t('plain');
    mkdirSync(join(d, '.git'));
    const report = init(d);
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).not.toContain('already describes its deploy');
    expect(formatInitReport(report, { verbose: false })).not.toContain('please check');
    expect(formatInitReport(report, { verbose: false })).toContain('is a stub');
  });
  it('a project folder WITHOUT .git: project wording, no delivery stub', () => {
    const d = t('nogit');
    mkdirSync(join(d, 'app', '.git'), { recursive: true });
    init(d);
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('the repos of this project');
    expect(md).not.toContain('Kando loop — delivery');
  });
  it('the stub carries the not-filled-in marker', () => {
    const d = t('m');
    mkdirSync(join(d, '.git'));
    init(d);
    expect(readFileSync(join(d, 'CLAUDE.md'), 'utf8')).toContain('<!-- kando:delivery-unfilled');
  });
  it('points to an existing Release & Deploy heading and the report says please check', () => {
    const d = t('h');
    mkdirSync(join(d, '.git'));
    writeFileSync(join(d, 'CLAUDE.md'), '# R\n\n## Release & Deploy\n\nTag it.\n');
    const report = init(d);
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    const stub = md.slice(md.indexOf('## Kando loop — delivery'));
    expect(stub).toContain('Release & Deploy');
    expect(stub).toContain('<!-- kando:delivery-unfilled');
    expect(formatInitReport(report, { verbose: false })).toMatch(/please check[^\n]*Release & Deploy/);
  });
  it('an existing delivery section stays byte for byte', () => {
    const d = t('b');
    mkdirSync(join(d, '.git'));
    const own = '# R\n\n## Kando loop — delivery\n\nNothing to deliver.\n\n## Other\n\nx\n';
    writeFileSync(join(d, 'CLAUDE.md'), own);
    init(d);
    const md = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    expect(md).toContain('## Kando loop — delivery\n\nNothing to deliver.\n\n## Other\n\nx\n');
    expect(md).not.toContain('delivery-unfilled');
  });
});

describe('init settings split (KDO-181)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-inits-${n}-`));
  const j = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
  it('hook + enabledMcpjsonServers go to settings.json, permissions stay local', () => {
    const d = t('s');
    init(d);
    const shared = j(join(d, '.claude', 'settings.json'));
    const local = j(join(d, '.claude', 'settings.local.json'));
    expect(shared.enabledMcpjsonServers).toEqual(['kando']);
    expect(shared.hooks.UserPromptSubmit[0].hooks[0].command).toContain('kando-workflow.mjs');
    expect(shared.permissions).toBeUndefined();
    expect(local.permissions.allow).toContain('mcp__kando__update_ticket');
  });
  it('migrates old local entries and registers the hook exactly once; idempotent', () => {
    const d = t('mig');
    mkdirSync(join(d, '.claude'));
    writeFileSync(
      join(d, '.claude', 'settings.local.json'),
      JSON.stringify({
        enabledMcpjsonServers: ['kando', 'other'],
        hooks: {
          UserPromptSubmit: [
            { hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/kando-workflow.mjs"' }] },
            { hooks: [{ type: 'command', command: 'echo mine' }] },
          ],
        },
        permissions: { allow: ['Bash(ls)'] },
      }),
    );
    init(d);
    const local = j(join(d, '.claude', 'settings.local.json'));
    expect(local.enabledMcpjsonServers).toEqual(['other']);
    expect(JSON.stringify(local.hooks)).not.toContain('kando-workflow');
    expect(JSON.stringify(local.hooks)).toContain('echo mine');
    expect(local.permissions.allow).toContain('Bash(ls)');
    const shared = j(join(d, '.claude', 'settings.json'));
    const count = (JSON.stringify(shared.hooks) + JSON.stringify(local.hooks)).split('kando-workflow').length - 1;
    expect(count).toBe(1);
    const a = readFileSync(join(d, '.claude', 'settings.json'), 'utf8');
    const b = readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8');
    const second = init(d);
    expect(readFileSync(join(d, '.claude', 'settings.json'), 'utf8')).toBe(a);
    expect(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8')).toBe(b);
    expect(second.changes.every((c) => c.status === 'unchanged')).toBe(true);
  });
});

describe('init: ignored hook files (KDO-183)', () => {
  const j = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
  const realRepo = (ignore?: string) => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init183-'));
    execFileSync('git', ['init', '-q'], { cwd: d });
    if (ignore !== undefined) writeFileSync(join(d, '.gitignore'), ignore);
    return d;
  };

  it('puts the hook into settings.local.json and names the gitignore exception when .claude/* is ignored', () => {
    const d = realRepo('.claude/*\n!.claude/settings.json\n');
    const report = init(d);
    const shared = j(join(d, '.claude', 'settings.json'));
    const local = j(join(d, '.claude', 'settings.local.json'));
    expect(JSON.stringify(shared.hooks ?? {})).not.toContain('kando-workflow');
    expect(JSON.stringify(local.hooks)).toContain('kando-workflow.mjs');
    expect(formatInitReport(report)).toContain('!.claude/hooks/');
    expect(readFileSync(join(d, '.gitignore'), 'utf8')).not.toContain('!.claude/hooks');
  });

  it('keeps the hook in settings.json when nothing is ignored', () => {
    const d = realRepo();
    const report = init(d);
    expect(JSON.stringify(j(join(d, '.claude', 'settings.json')).hooks)).toContain('kando-workflow.mjs');
    expect(JSON.stringify(j(join(d, '.claude', 'settings.local.json')).hooks ?? {})).not.toContain('kando-workflow');
    expect(formatInitReport(report)).not.toContain('!.claude/hooks/');
  });

  it("keeps today's behaviour outside a git repo", () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init183-nogit-'));
    const report = init(d);
    expect(JSON.stringify(j(join(d, '.claude', 'settings.json')).hooks)).toContain('kando-workflow.mjs');
    expect(formatInitReport(report)).not.toContain('!.claude/hooks/');
  });
});

describe('init: worktree-safe hook command (KDO-187)', () => {
  const t = (n: string) => mkdtempSync(join(tmpdir(), `kando-init187-${n}-`));
  const hookCommandsOf = (file: string): string[] =>
    (JSON.parse(readFileSync(file, 'utf8')).hooks?.UserPromptSubmit ?? []).flatMap((e: any) =>
      e.hooks.map((h: any) => h.command),
    );
  const installed = (dir: string) => hookCommandsOf(join(dir, '.claude', 'settings.json'))[0];
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
      cwd,
      stdio: 'pipe',
    });
  // Run it the way Claude Code does: through a POSIX shell with the project dir in the env.
  // `sh` comes from PATH: on Windows that is Git for Windows, which Claude Code uses for hooks.
  const hasSh = spawnSync('sh', ['-c', 'exit 0']).status === 0;
  const itSh = (name: string, fn: () => void) =>
    it.skipIf(!hasSh)(hasSh ? name : `${name} (skipped: no \`sh\` on PATH; on Windows install Git for Windows)`, fn);
  const run = (command: string, projectDir: string, cwd = projectDir) => {
    const r = spawnSync('sh', ['-c', command], {
      cwd,
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
      input: JSON.stringify({ prompt: 'work on KDO-1' }),
      encoding: 'utf8',
    });
    return { code: r.status, out: r.stdout };
  };

  itSh('behaves the same in the main folder and in a git worktree', () => {
    const root = join(t('wt'), 'my repo'); // a space, to pin the quoting
    mkdirSync(root);
    git(root, 'init', '-q');
    init(root);
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'x');
    const command = installed(root);
    const main = run(command, root);
    expect(main.code).toBe(0);
    expect(main.out).not.toBe('');

    const wt = join(root, '.tickets', 'T-1', 'repo');
    git(root, 'worktree', 'add', '-q', wt, '-b', 'T-1');
    expect(run(command, wt)).toEqual(main);
    mkdirSync(join(wt, 'sub'));
    expect(run(command, join(wt, 'sub'))).toEqual(main); // project dir without .claude of its own
    expect(run(command, join(root, '.tickets', 'T-1'))).toEqual(main); // ticket folder, not itself a checkout
  });

  itSh('falls back to $CLAUDE_PROJECT_DIR outside git', () => {
    const d = t('nogit');
    init(d);
    expect(run(installed(d), d).code).toBe(0);
  });

  itSh('still finds the hook of a project that is a subfolder of a repo', () => {
    const root = t('mono');
    git(root, 'init', '-q');
    const pkg = join(root, 'packages', 'api');
    mkdirSync(pkg, { recursive: true });
    init(pkg);
    expect(run(installed(pkg), pkg).code).toBe(0);
  });

  const oldForms = {
    'the $CLAUDE_PROJECT_DIR form': 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/kando-workflow.mjs"',
    'the cwd workaround': 'node "$(git rev-parse --show-toplevel)/.claude/hooks/kando-workflow.mjs"',
    'the git -C workaround':
      'node "$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel)/.claude/hooks/kando-workflow.mjs"',
  };
  for (const [name, old] of Object.entries(oldForms)) {
    it(`replaces ${name} with the worktree-safe command, idempotently`, () => {
      const d = t('mig');
      mkdirSync(join(d, '.claude'));
      const file = join(d, '.claude', 'settings.json');
      writeFileSync(file, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: old }] }] } }));
      init(d);
      const after = hookCommandsOf(file);
      expect(after).toHaveLength(1);
      expect(after[0]).not.toBe(old);
      expect(after[0]).toContain('git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel');
      const text = readFileSync(file, 'utf8');
      init(d);
      expect(readFileSync(file, 'utf8')).toBe(text);
    });
  }
});

describe('init: end-of-loop command is pre-granted (KDO-214, V-169)', () => {
  it('allows kando-suite loop ended for Bash and PowerShell, and nothing wider', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214a-'));
    init(d);
    init(d);
    const allow: string[] = JSON.parse(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8')).permissions.allow;
    expect(allow.filter((a) => a.includes('kando-suite'))).toEqual([
      'Bash(kando-suite loop ended *)',
      'PowerShell(kando-suite loop ended *)',
    ]);
  });
});

describe('init: ignored hooks with an old entry in settings.json (KDO-214, V-200)', () => {
  const j = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
  const foreign = { type: 'command', command: 'node .claude/hooks/other.mjs' };
  const old = { type: 'command', command: 'node .claude/hooks/kando-workflow.mjs' };
  const kandoHooks = (s: any): number =>
    Object.values(s.hooks ?? {}).flat().flatMap((e: any) => e.hooks).filter((h: any) => h.command.includes('kando-workflow')).length;
  const project = (gitignore: string) => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214b-'));
    execFileSync('git', ['init', '-q'], { cwd: d });
    mkdirSync(join(d, '.claude'));
    writeFileSync(join(d, '.gitignore'), gitignore);
    writeFileSync(
      join(d, '.claude', 'settings.json'),
      JSON.stringify({
        model: 'sonnet',
        hooks: {
          UserPromptSubmit: [{ hooks: [foreign, old] }, { hooks: [old] }],
          Stop: [{ hooks: [foreign] }],
        },
      }),
    );
    return d;
  };

  it('leaves exactly one kando hook, in settings.local.json, and keeps everything else', () => {
    const d = project('.claude/*\n!.claude/settings.json\n');
    const report = init(d);
    const shared = j(join(d, '.claude', 'settings.json'));
    const local = j(join(d, '.claude', 'settings.local.json'));
    expect(kandoHooks(shared)).toBe(0);
    expect(kandoHooks(local)).toBe(1);
    expect(shared.hooks).toEqual({ UserPromptSubmit: [{ hooks: [foreign] }], Stop: [{ hooks: [foreign] }] });
    expect(shared.model).toBe('sonnet');
    expect(formatInitReport(report)).toMatch(/removed the Kando workflow hook from \.claude\/settings\.json/);
  });

  it('is idempotent and reports the removal only once', () => {
    const d = project('.claude/hooks/\n');
    init(d);
    const read = () => ['settings.json', 'settings.local.json'].map((f) => readFileSync(join(d, '.claude', f), 'utf8'));
    const before = read();
    const report = init(d);
    expect(read()).toEqual(before);
    expect(formatInitReport(report)).not.toMatch(/removed the Kando workflow hook/);
  });

  it('keeps the hook in settings.json when the hook files are not ignored', () => {
    const d = project('');
    const report = init(d);
    expect(kandoHooks(j(join(d, '.claude', 'settings.json')))).toBe(1);
    expect(kandoHooks(j(join(d, '.claude', 'settings.local.json')))).toBe(0);
    expect(formatInitReport(report)).not.toMatch(/removed the Kando workflow hook/);
  });
});

describe('init: hint about the old "plan in the ticket body" rule (KDO-214, V-202)', () => {
  const oldRule =
    '**Ticket record-then-code gate**: before ANY repo Edit/Write for a ticket `KEY-N`, its body must hold a `## 🤖 Claude — Plan` section and it must be in the in-progress column.';
  const newRule =
    "Before ANY repo Edit/Write it must carry a comment opening with `plan`. The ticket body stays the human's — never append plan or done sections to it.";

  it('finds the old rule with its line, in English and German, also with CRLF', () => {
    expect(findOutdatedPlanRules(`# x\r\n\r\n${oldRule}\r\n`)).toEqual([3]);
    expect(findOutdatedPlanRules('append a "## 🤖 Claude — Plan" section to its body')).toEqual([1]);
    expect(findOutdatedPlanRules('a\nDer Plan gehört in den Ticket-Text.')).toEqual([2]);
    expect(findOutdatedPlanRules(`MCP server: no backend change. ${oldRule}`)).toEqual([1]);
  });

  it('stays silent for the current rule and for text that forbids or only recalls the old one', () => {
    for (const text of [
      newRule,
      'add_comment(KEY-N) with your plan, opening the comment with "plan" (leave the body alone — it is the human\'s spec)',
      'Older tickets carry `## 🤖 Claude — Plan` sections in their bodies.',
      'Keinen Plan in den Ticket-Text schreiben.',
      'Der Plan steht nie im Ticket-Text.',
    ]) {
      expect(findOutdatedPlanRules(text)).toEqual([]);
    }
  });

  it('names file and line and leaves the rule as it is', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214c-'));
    writeFileSync(join(d, 'CLAUDE.md'), `# x\n\n${oldRule}\n`);
    const out = formatInitReport(init(d));
    expect(out).toContain('CLAUDE.md:3');
    expect(readFileSync(join(d, 'CLAUDE.md'), 'utf8')).toContain(oldRule);
  });

  it('checks the repos of a project folder too', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214d-'));
    mkdirSync(join(d, 'app', '.git'), { recursive: true });
    writeFileSync(join(d, 'app', 'CLAUDE.md'), `${oldRule}\n`);
    expect(formatInitReport(init(d))).toContain('app/CLAUDE.md:1');
  });

  it('gives no hint without the old rule', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214e-'));
    writeFileSync(join(d, 'CLAUDE.md'), `${newRule}\n`);
    expect(formatInitReport(init(d))).not.toMatch(/Outdated rule/);
  });
});

describe('init: tracked or doubtful hook files are not "ignored" (KDO-214 review)', () => {
  const read = (d: string, f: string) => readFileSync(join(d, '.claude', f), 'utf8');
  const forceAdded = () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214f-'));
    execFileSync('git', ['init', '-q'], { cwd: d });
    init(d); // nothing ignored yet: hook in settings.json
    writeFileSync(join(d, '.gitignore'), '.claude/*\n!.claude/settings.json\n');
    execFileSync('git', ['add', '-f', '.claude/hooks', '.claude/settings.json'], { cwd: d });
    return d;
  };

  it('keeps the committed entry when the hook files are force-added despite an ignore rule', () => {
    const d = forceAdded();
    const before = read(d, 'settings.json');
    const report = init(d);
    expect(read(d, 'settings.json')).toBe(before);
    expect(before).toContain('kando-workflow');
    expect(read(d, 'settings.local.json')).not.toContain('kando-workflow');
    expect(report.hookIgnored).toBeUndefined();
    expect(report.sharedHookRemoved).toBeUndefined();
  });

  it('deletes nothing when git cannot be run', () => {
    const d = mkdtempSync(join(tmpdir(), 'kando-init214g-'));
    execFileSync('git', ['init', '-q'], { cwd: d });
    init(d);
    writeFileSync(join(d, '.gitignore'), '.claude/*\n!.claude/settings.json\n');
    const saved = process.env.PATH;
    process.env.PATH = '';
    try {
      init(d);
    } finally {
      process.env.PATH = saved;
    }
    expect(read(d, 'settings.json')).toContain('kando-workflow');
  });
});

describe('findOutdatedPlanRules: negations (KDO-214 review)', () => {
  it('is not hidden by an unrelated not/nicht', () => {
    for (const text of [
      'Do not write code before the plan section is in the ticket body.',
      'Ohne Plan im Ticket-Text wird nicht gearbeitet.',
      'You may not start until the body holds a `## 🤖 Claude — Plan` section.',
    ]) {
      expect(findOutdatedPlanRules(text)).toEqual([1]);
    }
  });

  it('accepts wording that replaces or forbids the old way', () => {
    for (const text of [
      'Post the plan as a comment instead of in the ticket body.',
      'The plan is a comment rather than a plan section in the ticket body.',
      'Plan als Kommentar statt Plan im Ticket-Text.',
      "Don't put the plan in the ticket body.",
      'Never append a `## 🤖 Claude — Plan` section.',
      'Der Plan gehört nicht in den Ticket-Text.',
    ]) {
      expect(findOutdatedPlanRules(text)).toEqual([]);
    }
  });
});
