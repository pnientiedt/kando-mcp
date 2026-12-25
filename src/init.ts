import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
  rmSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadTags } from './tags.js';

const LOOP_AUTH_MARKER = '## Kando autonomous loop — deploy authorization';
const LOOP_AUTH_BLOCK = `${LOOP_AUTH_MARKER}

The \`/kando-loop\` command runs an autonomous work loop that **spawns worker and reviewer subagents** (the Agent/Task tool) and lets them **commit and push to a \`kando-loop/*\` branch**, and lets the loop **merge that branch to this repo's base branch — whatever it is called (\`main\`, \`master\`, …) — and trigger the deploy** once a batch of tickets is worth shipping — that is its intended, sanctioned flow. The coordinator, not a worker, is what touches the base branch. Do not gate the loop's subagent dispatch, its branch pushes, or its deploys behind asking. (Added by the Kando MCP installer so /kando-loop runs under auto mode; delete this section to withdraw the authorization.)`;

/**
 * The same authorization for a PROJECT folder that holds several repos (KDO-180):
 * it names "the repos of this project" instead of "this repo", because the loop
 * cuts one `kando-loop/*` branch, merges and delivers PER touched repo.
 */
const LOOP_AUTH_BLOCK_PROJECT = `${LOOP_AUTH_MARKER}

The \`/kando-loop\` command runs an autonomous work loop from this project folder. It **spawns worker and reviewer subagents** (the Agent/Task tool) and lets them **commit and push to a \`kando-loop/*\` branch** in the repos of this project, and lets the loop **merge that branch to each touched repo's base branch — whatever it is called (\`main\`, \`master\`, …) — and trigger that repo's delivery** once a batch of tickets is worth shipping — that is its intended, sanctioned flow. The coordinator, not a worker, is what touches a base branch. Do not gate the loop's subagent dispatch, its branch pushes, or its deploys behind asking. (Added by the Kando MCP installer so /kando-loop runs under auto mode; delete this section to withdraw the authorization.)`;

const DELIVERY_MARKER = '## Kando loop — delivery';
/**
 * The "not filled in" mark of the stub (KDO-181). The loop looks for it: a repo whose
 * delivery section still carries it (or has no section) is merged and verified, but its
 * tickets are NOT shipped — they get human-needed instead. Whoever fills the section in
 * removes this line.
 */
export const DELIVERY_UNFILLED_MARK = '<!-- kando:delivery-unfilled — remove this line once the section below is filled in -->';
const DELIVERY_BLOCK = `${DELIVERY_MARKER}

${DELIVERY_UNFILLED_MARK}

The autonomous loop always delivers after merging a batch to this repo's base branch; this section says what that means HERE. Replace this text with a few lines the loop can follow, for example:

- "Pushing the base branch deploys; wait for the pipeline run of the merge commit."
- "Bump the version (\`npm version patch\`), push the branch and the tag, wait for the publish workflow."
- "Nothing to deliver — merge and verify with \`npm test\`."

Until this is filled in, the loop merges and verifies with the repo's own tests, but does not mark tickets shipped.`;

/** A heading in `text` that looks like a deploy/release description (other than our own section). */
export function findDeployHeading(text: string): string | null {
  for (const line of (text ?? '').split('\n')) {
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m && /deploy|release/i.test(m[1]) && !line.includes(DELIVERY_MARKER) && !line.includes(LOOP_AUTH_MARKER)) return line.trim();
  }
  return null;
}

/**
 * Add the delivery-section stub unless the repo already has the section (human text is
 * never touched, not even a byte). With an existing deploy/release heading the stub
 * points at it but stays marked as unfilled.
 */
export function ensureDeliverySection(text: string): string {
  const src = text ?? '';
  if (src.includes(DELIVERY_MARKER)) return src;
  const heading = findDeployHeading(src);
  const block = heading
    ? DELIVERY_BLOCK.replace(
        '\n\nThe autonomous loop',
        `\n\nThis repo already describes its deploy under "${heading.replace(/^#+\s*/, '')}" — see there, then replace this stub with what the loop should do (or "Nothing to deliver").\n\nThe autonomous loop`,
      )
    : DELIVERY_BLOCK;
  const base = src.trimEnd();
  return (base ? base + '\n\n' : '') + block + '\n';
}

/**
 * Ensure a repo's CLAUDE.md carries the CURRENT loop deploy-authorization section.
 *
 * Replaces a stale block rather than skipping it: the marker is stable across
 * versions, so a repo installed by an older `init` would otherwise keep wording that
 * authorizes something the loop no longer does — and re-running `init`, the obvious
 * fix, would silently do nothing. Idempotent: re-running on a current block
 * reproduces it byte for byte.
 *
 * The block ends at the next top-level `## ` heading, which is how the installer has
 * always written it — a leaf section. A hand-edited block carrying `###` subsections
 * of its own would lose them, and that is the intended trade: the block is ours.
 */
export function ensureLoopAuthorization(text: string, opts: { project?: boolean } = {}): string {
  const src = text ?? '';
  const LOOP_AUTH_BLOCK_ = opts.project ? LOOP_AUTH_BLOCK_PROJECT : LOOP_AUTH_BLOCK;
  const at = src.indexOf(LOOP_AUTH_MARKER);
  if (at === -1) {
    const base = src.trimEnd();
    return (base ? base + '\n\n' : '') + LOOP_AUTH_BLOCK_ + '\n';
  }
  const rest = src.slice(at + LOOP_AUTH_MARKER.length);
  const nextHeading = rest.search(/\n## /);
  const before = src.slice(0, at).trimEnd();
  const after = nextHeading === -1 ? '' : rest.slice(nextHeading + 1);
  return (before ? before + '\n\n' : '') + LOOP_AUTH_BLOCK_ + '\n' + (after ? '\n' + after : '');
}

/**
 * The Kando tools the autonomous loop actually calls, pre-granted so an unattended run
 * cannot stall on a permission prompt — a wait that emits nothing, which is the exact
 * failure mode the loop's liveness design exists to remove.
 *
 * Destructive tools are deliberately absent. `delete_ticket` is permanent, and
 * `delete_tag` / `delete_release` strip from every item on the board; a run with standing
 * authorization to push should not be one stray instruction away from any of them. The
 * shipped `kando-worker` agent also withholds them, so this list is the second of two
 * independent barriers rather than the only one.
 *
 * `edit_comment` and `delete_comment` are absent for a related reason: the comment thread
 * is the loop's record of what was planned and what the reviewer found, and a record the
 * run can rewrite is worth less than one it can only append to.
 */
export const LOOP_TOOL_PERMISSIONS = [
  'mcp__kando__list_boards',
  'mcp__kando__get_board',
  'mcp__kando__get_ticket',
  'mcp__kando__search_tickets',
  'mcp__kando__next_task',
  'mcp__kando__loop_preview',
  'mcp__kando__ensure_tag',
  'mcp__kando__update_ticket',
  'mcp__kando__move_ticket',
  'mcp__kando__create_story',
  'mcp__kando__create_subtask',
  'mcp__kando__list_comments',
  'mcp__kando__add_comment',
  'mcp__kando__get_image',
  'mcp__kando__upload_image',
];

/**
 * The loop reports its end to the Kando-Suite with this one command (KDO-214); a
 * prompt there would leave an unattended run hanging. Nothing else of `kando-suite`.
 */
export const LOOP_END_PERMISSIONS = ['Bash(kando-suite loop ended *)', 'PowerShell(kando-suite loop ended *)'];

/** Add tool permissions to settings.permissions.allow. Idempotent; preserves everything else. */
export function ensureToolPermissions(settings: any, tools: string[]): any {
  const out = settings && typeof settings === 'object' ? { ...settings } : {};
  const permissions = { ...(out.permissions ?? {}) };
  const allow = Array.isArray(permissions.allow) ? [...permissions.allow] : [];
  for (const tool of tools) if (!allow.includes(tool)) allow.push(tool);
  permissions.allow = allow;
  out.permissions = permissions;
  return out;
}

/** Destination repo-relative paths for a set of skill + command + agent source files (used in tests). */
export function relTargets(skillFiles: string[], commandFiles: string[], agentFiles: string[] = []) {
  return {
    skills: skillFiles.map((f) => `.claude/skills/${f}`),
    commands: commandFiles.map((f) => `.claude/commands/${f}`),
    agents: agentFiles.map((f) => `.claude/agents/${f}`),
  };
}

export type ChangeStatus = 'added' | 'updated' | 'unchanged' | 'removed';
export type InitChange = { path: string; status: ChangeStatus };
export type InstalledVersion =
  | { kind: 'fresh' }
  | { kind: 'legacy' }
  | { kind: 'installed'; version: string };
export type InitReport = {
  previous: InstalledVersion;
  current: string;
  target: string;
  changes: InitChange[];
  /** True when the target sits inside a git work tree (drives the commit hint). */
  inGitRepo?: boolean;
  /** Project mode (KDO-181): the code repos found in direct subfolders, with their installed kando version. */
  projectRepos?: { name: string; version: string | null }[];
  /** Single-repo delivery stub still unfilled: the deploy heading it points at, or null. */
  deliveryUnfilled?: { heading: string | null };
  /** KDO-186: project mode — the sub-repos whose delivery section is still the unfilled stub. */
  deliveryUnfilledRepos?: string[];
  /** KDO-183: git ignores the hook files while settings.json is versioned; the hook went to settings.local.json. */
  hookIgnored?: { exception: string };
  /** KDO-214: the hook was also in the versioned settings.json and was removed there. */
  sharedHookRemoved?: boolean;
  /** KDO-214: places where a CLAUDE.md still demands the plan in the ticket body. */
  outdatedRules?: { path: string; line: number }[];
};

// The rule from before comments existed: the plan as a section of the ticket body.
const OLD_PLAN_RULE = [
  /🤖\s*Claude\s*[—–-]+\s*Plan\b/,
  /\bPlan\b.{0,60}?\b(im|in den|in the)\s+(Ticket-?(Text|Body)\b|ticket(['’]s)? (body|description)\b)/i,
  /\bticket(['’]s)? (body|description)\b.{0,60}?\bplan section\b/i,
];
// A sentence that forbids or replaces the old way, or only recalls it, is not the old
// rule. A bare "not"/"nicht" elsewhere in the sentence must not hide one.
const NOT_A_DEMAND = [
  /\b(never|not|don['’]t)\s+(append|add|write|put)\s+(a |the |any |your )?(plan\b|section\b|it\b|`|#)/i,
  /\b(never|not)\s+(in|into)\s+(the )?(ticket\b|body\b|description\b)/i,
  /\b(no longer|instead of|rather than|older|formerly)\b/i,
  /\b(nie|niemals|nicht)\s+(mehr\s+)?(in|im)\b/i,
  /\b(kein(e|en)?\s+(Plan|Abschnitt)|statt|anstatt|früher\w*)/i,
];

/** Line numbers (1-based) where `text` still demands the plan in the ticket body. */
export function findOutdatedPlanRules(text: string): number[] {
  return text.split('\n').flatMap((line, i) =>
    line.split(/(?<=[.!?;])\s+/).some((s) => !NOT_A_DEMAND.some((re) => re.test(s)) && OLD_PLAN_RULE.some((re) => re.test(s)))
      ? [i + 1]
      : [],
  );
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;

/** Numeric semver (x.y.z) compare: negative, 0, or positive. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Write `content` only if it differs from what is on disk; report what happened. */
export function writeTracked(path: string, content: string | Buffer): 'added' | 'updated' | 'unchanged' {
  const buf = typeof content === 'string' ? Buffer.from(content) : content;
  let status: 'added' | 'updated' = 'added';
  if (existsSync(path)) {
    if (readFileSync(path).equals(buf)) return 'unchanged';
    status = 'updated';
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
  return status;
}

/** Which kando (if any) is installed in `target`, from the version marker. Never throws. */
export function readInstalledVersion(target: string): InstalledVersion {
  const markerPath = join(target, '.claude', 'kando.json');
  const hasTraces = (): boolean => {
    if (existsSync(join(target, '.claude', 'skills', 'kando'))) return true;
    try {
      return !!readJson(join(target, '.mcp.json'))?.mcpServers?.kando;
    } catch {
      return false;
    }
  };
  if (existsSync(markerPath)) {
    try {
      const v = JSON.parse(readFileSync(markerPath, 'utf8'))?.version;
      if (typeof v === 'string' && VERSION_RE.test(v)) return { kind: 'installed', version: v };
    } catch {
      /* corrupt marker → legacy */
    }
    return { kind: 'legacy' };
  }
  return hasTraces() ? { kind: 'legacy' } : { kind: 'fresh' };
}

/** The running package's version. */
function packageVersion(pkgRoot: string): string {
  return JSON.parse(readFileSync(join(pkgRoot, '..', 'package.json'), 'utf8')).version;
}

/** Recursively copy a directory's files into destDir (skipping .gitkeep), reporting each (absolute dest path). */
export function copyTree(srcDir: string, destDir: string): { path: string; status: 'added' | 'updated' | 'unchanged' }[] {
  const out: { path: string; status: 'added' | 'updated' | 'unchanged' }[] = [];
  if (!existsSync(srcDir)) return out;
  for (const entry of readdirSync(srcDir)) {
    if (entry === '.gitkeep') continue;
    const src = join(srcDir, entry);
    const dest = join(destDir, entry);
    if (statSync(src).isDirectory()) out.push(...copyTree(src, dest));
    else out.push({ path: dest, status: writeTracked(dest, readFileSync(src)) });
  }
  return out;
}

/** Human-readable report of what `init` did. Pure. */
/**
 * KDO-183: does git ignore the files init writes under `.claude/hooks/` while
 * `.claude/settings.json` stays versionable? Then a hook entry in settings.json
 * would point at a script a fresh clone does not have. Uses `git check-ignore`
 * WITH the index: a tracked file (`git add -f`) is in every clone and so not
 * ignored. init deletes on a "yes", so any failure (no git binary, not a real
 * repo) counts as "no".
 */
export function hookFilesIgnored(target: string): boolean {
  if (!gitWorkTreeRoot(target)) return false;
  // check-ignore exits 0 = ignored, 1 = not ignored, anything else = error.
  const check = (p: string): number | null =>
    spawnSync('git', ['check-ignore', '-q', p], { cwd: target, stdio: 'ignore' }).status;
  return check('.claude/hooks/kando-workflow.mjs') === 0 && check('.claude/settings.json') === 1;
}

export function formatInitReport(report: InitReport, opts: { verbose?: boolean } = {}): string {
  const { previous, current, changes } = report;
  const lines = [`kando-mcp init v${current} → ${report.target}`];
  if (previous.kind === 'fresh') lines.push(`Fresh install: v${current}`);
  else if (previous.kind === 'legacy') lines.push(`Update: unknown version → v${current}`);
  else {
    const c = compareVersions(previous.version, current);
    if (c === 0) lines.push(`Reinstall: v${current} (already current)`);
    else if (c > 0) lines.push(`Downgrade: v${previous.version} → v${current} (--force)`);
    else lines.push(`Update: v${previous.version} → v${current}`);
  }
  const unchanged = changes.filter((c) => c.status === 'unchanged');
  for (const c of changes) {
    if (c.status === 'added') lines.push(`  added      ${c.path}`);
    else if (c.status === 'updated') lines.push(`  updated    ${c.path}`);
    else if (c.status === 'removed') lines.push(`  removed    ${c.path} (legacy)`);
  }
  if (unchanged.length) {
    if (opts.verbose) for (const c of unchanged) lines.push(`  unchanged  ${c.path}`);
    else lines.push(`  unchanged  ${unchanged.length} files`);
  }
  if (changes.some((c) => c.status !== 'unchanged')) {
    lines.push('✓ Restart Claude Code to pick up the changes.');
    if (previous.kind === 'fresh') lines.push('Then run `kando-mcp login` if you have not.');
    if (report.inGitRepo) {
      lines.push(
        'Commit these files before running /kando-loop — it refuses to start on a dirty working tree.',
        '/kando-loop also needs an `origin` with a base branch. If it is missing: `git push -u origin <base>`, then `git remote set-head origin -a`.',
      );
    }
  } else lines.push('✓ Already up to date — nothing changed.');
  if (report.hookIgnored) {
    lines.push(
      `Hook: git ignores .claude/hooks/, so the workflow hook was registered in .claude/settings.local.json (not versioned) instead of settings.json.`,
      `To share it with the repo, add this exception to your .gitignore (init does not change it): ${report.hookIgnored.exception}`,
    );
  }
  if (report.sharedHookRemoved) {
    lines.push(
      'Hook: removed the Kando workflow hook from .claude/settings.json (its script is missing in a fresh clone, and it would run twice here).',
    );
  }
  for (const r of report.outdatedRules ?? []) {
    lines.push(
      `Outdated rule: ${r.path}:${r.line} wants the plan in the ticket body; the Kando hook wants it as a comment. Please update it (init does not change it).`,
    );
  }
  if (report.projectRepos?.length) {
    lines.push('Code repos in this project folder (init writes only their CLAUDE.md delivery stub):');
    for (const r of report.projectRepos) lines.push(`  ${r.name} (${r.version ? `kando v${r.version}` : 'not installed'})`);
    lines.push('Run `kando-mcp init` in each of them if you use those repos without the suite.');
  }
  if (report.deliveryUnfilled) {
    const h = report.deliveryUnfilled.heading;
    lines.push(
      h
        ? `Delivery: please check — CLAUDE.md has "${h.replace(/^#+\s*/, '')}"; the stub points there. Fill in "## Kando loop — delivery" and remove its unfilled mark, or tickets are never marked shipped.`
        : 'Delivery: "## Kando loop — delivery" in CLAUDE.md is a stub — fill it in and remove its unfilled mark, or tickets are never marked shipped.',
    );
  }
  if (report.deliveryUnfilledRepos?.length) {
    lines.push(
      `Delivery: "## Kando loop — delivery" in CLAUDE.md of ${report.deliveryUnfilledRepos.join(', ')} is a stub — fill it in and remove its unfilled mark, or tickets are never marked shipped.`,
    );
  }
  return lines.join('\n');
}

export function mergeMcpJson(existing: any, serverEntry: any): any {
  const out = existing && typeof existing === 'object' ? { ...existing } : {};
  out.mcpServers = { ...(out.mcpServers ?? {}) };
  out.mcpServers.kando = serverEntry;
  return out;
}

export function ensureGitignore(text: string, entry: string): string {
  const lines = text.split('\n').map((l) => l.trim());
  if (lines.includes(entry)) return text;
  const base = text.endsWith('\n') || text === '' ? text : text + '\n';
  return base + entry + '\n';
}

/** Remove every line that exactly matches `entry` (used to migrate an old ignore rule). */
export function removeGitignoreLine(text: string, entry: string): string {
  return text
    .split('\n')
    .filter((l) => l.trim() !== entry)
    .join('\n');
}

/**
 * Approve a project MCP server so a new session auto-loads it. Adds to
 * `enabledMcpjsonServers` (dedup) and removes the name from
 * `disabledMcpjsonServers` if it was previously rejected.
 */
export function enableMcpServer(existing: any, name: string): any {
  const out = existing && typeof existing === 'object' ? { ...existing } : {};
  const enabled = Array.isArray(out.enabledMcpjsonServers) ? [...out.enabledMcpjsonServers] : [];
  if (!enabled.includes(name)) enabled.push(name);
  out.enabledMcpjsonServers = enabled;
  if (Array.isArray(out.disabledMcpjsonServers)) {
    out.disabledMcpjsonServers = out.disabledMcpjsonServers.filter((s: string) => s !== name);
  }
  return out;
}

/**
 * Ensure the Kando UserPromptSubmit workflow hook is present with the given
 * command. Idempotent AND migrating: any prior hook whose command references
 * `kando-workflow` (the old bash `.sh` OR the new Node `.mjs`) is removed and
 * replaced, so re-running never duplicates and old installs get upgraded.
 * Non-Kando hooks are preserved.
 */
export function ensureWorkflowHook(settings: any, command: string): any {
  const out = settings && typeof settings === 'object' ? { ...settings } : {};
  const hooks = { ...(out.hooks ?? {}) };
  const list = ((Array.isArray(hooks.UserPromptSubmit) ? hooks.UserPromptSubmit : []) as any[])
    .map((e) => ({
      ...e,
      hooks: (e.hooks ?? []).filter(
        (h: any) => !String(h.command ?? '').includes('kando-workflow'),
      ),
    }))
    .filter((e) => (e.hooks ?? []).length > 0);
  list.push({ hooks: [{ type: 'command', command }] });
  hooks.UserPromptSubmit = list;
  out.hooks = hooks;
  return out;
}

/**
 * The hook command for a script below the project directory, safe in git
 * worktrees (KDO-187): `$CLAUDE_PROJECT_DIR` alone can point at a folder without
 * `.claude/hooks/` (a ticket workspace), so the script is looked up at the git
 * root first. Without git, or if the root has no such file (the project is a
 * subfolder of a repo), `$CLAUDE_PROJECT_DIR` is used. POSIX shell; on Windows
 * Claude Code runs hooks through Git Bash.
 */
function projectHookCommand(script: string): string {
  return `node "$(s='${script}'; d="$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel 2>/dev/null)"; [ -f "$d/$s" ] || d="$CLAUDE_PROJECT_DIR"; echo "$d/$s")"`;
}

/**
 * Drop every kando workflow hook from UserPromptSubmit. Other hooks and keys stay;
 * entries and containers emptied BY this are removed.
 */
export function removeWorkflowHook(settings: any): any {
  const isKando = (h: any): boolean => String(h.command ?? '').includes('kando-workflow');
  const list: any[] = settings?.hooks?.UserPromptSubmit;
  if (!Array.isArray(list) || !list.some((e) => (e.hooks ?? []).some(isKando))) return settings;
  const kept = list.flatMap((e) => {
    if (!(e.hooks ?? []).some(isKando)) return [e];
    const rest = e.hooks.filter((h: any) => !isKando(h));
    return rest.length ? [{ ...e, hooks: rest }] : [];
  });
  const out = { ...settings };
  const hooks = { ...out.hooks };
  if (kept.length) hooks.UserPromptSubmit = kept;
  else delete hooks.UserPromptSubmit;
  if (Object.keys(hooks).length) out.hooks = hooks;
  else delete out.hooks;
  return out;
}

/**
 * Strip what init now writes to the versioned settings.json out of the personal
 * settings.local.json: the kando MCP approval and the kando workflow hook. Other
 * entries (and other keys) stay; emptied containers are removed.
 */
export function removeKandoFromLocal(settings: any): any {
  const out = settings && typeof settings === 'object' ? { ...settings } : {};
  if (Array.isArray(out.enabledMcpjsonServers)) {
    out.enabledMcpjsonServers = out.enabledMcpjsonServers.filter((s: string) => s !== 'kando');
    if (out.enabledMcpjsonServers.length === 0) delete out.enabledMcpjsonServers;
  }
  if (Array.isArray(out.disabledMcpjsonServers)) {
    out.disabledMcpjsonServers = out.disabledMcpjsonServers.filter((s: string) => s !== 'kando');
    if (out.disabledMcpjsonServers.length === 0) delete out.disabledMcpjsonServers;
  }
  return removeWorkflowHook(out);
}

/**
 * The `.mcp.json` server entry: `npx -y kando-mcp serve`, the same on every
 * platform (KDO-191). The file is committed and shared between macOS, WSL and
 * Windows, so no `cmd /c` wrapper; a later `init` replaces an old one.
 */
export function mcpServerEntry(version?: string): { command: string; args: string[] } {
  // KDO-180: with a version the server is PINNED to the one `init` installed, so
  // server and skills update together (re-run `init` to move both).
  return { command: 'npx', args: ['-y', version ? `kando-mcp@${version}` : 'kando-mcp', 'serve'] };
}

function readJson(p: string): any {
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}
function readText(p: string): string {
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

/**
 * The root of the git work tree `dir` sits in, or `null` if it sits in none.
 *
 * Walks up to the filesystem root. `.git` is accepted as a **file** as well as a
 * directory: a linked worktree or a submodule checkout stores a `gitdir:` pointer
 * there, and both are ordinary places to install.
 *
 * Pure `fs` on purpose — `init` shells out to nothing, so it behaves the same on
 * Windows and on a machine with no `git` binary on PATH.
 */
export function gitWorkTreeRoot(dir: string): string | null {
  let cur = resolve(dir);
  for (;;) {
    if (existsSync(join(cur, '.git'))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return null; // filesystem root
    cur = parent;
  }
}

/** Direct subfolder names of `dir` that are submodules per `dir/.gitmodules`. */
function submodulePaths(dir: string): Set<string> {
  const out = new Set<string>();
  for (const m of readText(join(dir, '.gitmodules')).matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)) {
    out.add(m[1].replace(/\\/g, '/').replace(/\/+$/, ''));
  }
  return out;
}

/**
 * Which repos does `dir` hold? (KDO-181) Looks at `dir`'s OWN level only and never
 * walks up: `ownRepo` = `dir` has a `.git` (directory or worktree file); `subRepos` =
 * direct subfolders with a `.git`, minus submodules listed in `dir/.gitmodules`.
 * `project` = at least one subfolder repo. Whether `dir` is itself a repo does not
 * matter for the mode — a project folder with a project repo is still a project folder.
 */
export function detectRepos(dir: string): { ownRepo: boolean; subRepos: string[]; project: boolean } {
  const root = resolve(dir);
  const subs = submodulePaths(root);
  const subRepos = readdirSync(root, { withFileTypes: true })
    // Symlinked subfolders are skipped on purpose: a symlink is not a repo of this
    // folder (it points at a checkout elsewhere), which is what the loop's symlink guard protects.
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !subs.has(e.name) && existsSync(join(root, e.name, '.git')))
    .map((e) => e.name)
    .sort();
  return { ownRepo: existsSync(join(root, '.git')), subRepos, project: subRepos.length > 0 };
}

/**
 * Wire the Kando MCP into a target repo (cross-platform, pure Node):
 * `.mcp.json` → `npx kando-mcp@<version> serve`, skills/commands/agents into `.claude/`, the Node
 * workflow hook, settings approval + hook registration + loop tool permissions,
 * CLAUDE.md loop-auth, and
 * `.gitignore` for the personal settings file. `init` also runs legacy cleanup
 * (see cleanupLegacy in this module).
 */
export function init(targetDir: string, opts: { force?: boolean } = {}): InitReport {
  const target = resolve(targetDir);
  // The install target is a CLAUDE PROJECT directory — the directory you start the
  // agent in — not necessarily a repo root. A monorepo package, a worktree, a plain
  // notes folder: all valid. Only `/kando-loop` needs git, and it needs it at run
  // time, not here; `serve` never touches it. The one thing worth refusing is a
  // path that isn't there, which is a typo rather than a project.
  if (!existsSync(target)) throw new Error(`${target} does not exist — create it first`);
  const pkgRoot = dirname(fileURLToPath(import.meta.url)); // src/ (dev) or dist/ (built)
  const current = packageVersion(pkgRoot);
  const previous = readInstalledVersion(target);

  // Downgrade guard — before ANY write, legacy cleanup included.
  if (previous.kind === 'installed' && compareVersions(previous.version, current) > 0 && !opts.force) {
    throw new Error(
      `Installed kando v${previous.version} is newer than this init (v${current}) — likely a stale npx cache. Try: npx kando-mcp@latest init. To downgrade anyway, re-run with --force.`,
    );
  }

  const changes: InitChange[] = [];
  const rel = (abs: string): string => relative(target, abs).split(sep).join('/');
  const track = (abs: string, content: string | Buffer): void => {
    changes.push({ path: rel(abs), status: writeTracked(abs, content) });
  };

  // 0) remove stale artifacts from the old bundle-in-repo (bot credentials) model
  for (const p of cleanupLegacy(target)) changes.push({ path: p, status: 'removed' });

  // 1) .mcp.json → npx kando-mcp serve
  const mcpJsonPath = join(target, '.mcp.json');
  track(mcpJsonPath, JSON.stringify(mergeMcpJson(readJson(mcpJsonPath), mcpServerEntry(current)), null, 2) + '\n');

  // 2) skills + commands + agents (shipped in the package)
  for (const dir of ['skills', 'commands', 'agents']) {
    for (const c of copyTree(join(pkgRoot, '..', dir), join(target, '.claude', dir))) {
      changes.push({ path: rel(c.path), status: c.status });
    }
  }

  // 3) Node workflow hook (shipped asset), invoked via `node`
  const hooksDir = join(target, '.claude', 'hooks');
  track(join(hooksDir, 'kando-workflow.mjs'), readFileSync(join(pkgRoot, '..', 'assets', 'kando-workflow.mjs')));
  // The loop's verification waiter. Not a hook — the coordinator runs it under
  // Monitor — but it lives here so `init` ships it with the hook it sits beside.
  track(join(hooksDir, 'kando-verify-wait.mjs'), readFileSync(join(pkgRoot, '..', 'assets', 'kando-verify-wait.mjs')));
  const hookCmd = projectHookCommand('.claude/hooks/kando-workflow.mjs');

  // 4) settings. The hook registration and the MCP approval go in the VERSIONED
  // `.claude/settings.json` so they travel with the repo; `settings.local.json`
  // (personal, gitignored) keeps only the loop's tool permissions.
  // Claude Code's settings reference lists `enabledMcpjsonServers` with scope "Any
  // file" (user, project, local, managed), so the project `settings.json` is honored
  // (checked KDO-181 against code.claude.com/docs/en/settings-reference).
  const sharedPath = join(target, '.claude', 'settings.json');
  let shared = enableMcpServer(readJson(sharedPath), 'kando');
  const hookIgnored = hookFilesIgnored(target);
  // An ignored hook script is missing in a fresh clone, so an older entry in the
  // versioned file goes too (KDO-214).
  const withHook = shared;
  shared = hookIgnored ? removeWorkflowHook(shared) : ensureWorkflowHook(shared, hookCmd);
  const sharedHookRemoved = hookIgnored && shared !== withHook;
  track(sharedPath, JSON.stringify(shared, null, 2) + '\n');

  const settingsPath = join(target, '.claude', 'settings.local.json');
  // Migration: older installs put those two entries here; drop them so the hook
  // does not run twice (settings merge across files).
  let settings = removeKandoFromLocal(readJson(settingsPath));
  settings = ensureToolPermissions(settings, [...LOOP_TOOL_PERMISSIONS, ...LOOP_END_PERMISSIONS]);
  if (hookIgnored) settings = ensureWorkflowHook(settings, hookCmd);
  track(settingsPath, JSON.stringify(settings, null, 2) + '\n');

  // 5) CLAUDE.md loop-auth. PROJECT MODE = at least one direct subfolder is a repo
  // (KDO-181), whether or not the folder has a `.git` of its own; the project repo
  // is just another repo and gets no delivery section. init writes only into its
  // own target, never into the code repos.
  const claudeMdPath = join(target, 'CLAUDE.md');
  const layout = detectRepos(target);
  const isRepo = gitWorkTreeRoot(target) !== null;
  let claudeMd = ensureLoopAuthorization(readText(claudeMdPath), { project: layout.project });
  if (isRepo && !layout.project) claudeMd = ensureDeliverySection(claudeMd);
  track(claudeMdPath, claudeMd);
  const unfilled = isRepo && !layout.project && claudeMd.includes(DELIVERY_UNFILLED_MARK);
  // KDO-186: in project mode every sub-repo gets the delivery stub (its own CLAUDE.md,
  // nothing else) unless it already has the section; human text is never touched.
  const unfilledRepos: string[] = [];
  if (layout.project) {
    for (const name of layout.subRepos) {
      const p = join(target, name, 'CLAUDE.md');
      const next = ensureDeliverySection(readText(p));
      track(p, next);
      if (next.includes(DELIVERY_UNFILLED_MARK)) unfilledRepos.push(name);
    }
  }
  const outdatedRules = ['CLAUDE.md', ...layout.subRepos.map((name) => `${name}/CLAUDE.md`)].flatMap((path) =>
    findOutdatedPlanRules(readText(join(target, path))).map((line) => ({ path, line })),
  );
  const projectRepos = layout.project
    ? layout.subRepos.map((name) => {
        const v = readInstalledVersion(join(target, name));
        return { name, version: v.kind === 'installed' ? v.version : null };
      })
    : undefined;

  // 6) .gitignore — ignore the personal settings file, but only where git is
  // watching. Outside a work tree there is nothing to ignore, and writing a
  // .gitignore into a plain directory is litter.
  //
  // The entry goes in the TARGET's own .gitignore, never the repo root's, even when
  // the target is a package deep inside a monorepo: `.claude/settings.local.json`
  // contains a slash, so git anchors it to the directory holding the .gitignore. At
  // the root it would silently fail to match `packages/api/.claude/...`.
  if (gitWorkTreeRoot(target)) {
    const giPath = join(target, '.gitignore');
    track(giPath, ensureGitignore(readText(giPath), '.claude/settings.local.json'));
  }

  // 7) version marker — last, so a half-failed init is not recorded as installed
  // The role tags live here, in ONE place; skills, agents and the server read them.
  // A name a human already changed is kept.
  track(
    join(target, '.claude', 'kando.json'),
    JSON.stringify({ version: current, tags: loadTags(target) }, null, 2) + '\n',
  );

  return {
    previous,
    current,
    target,
    changes,
    inGitRepo: gitWorkTreeRoot(target) !== null,
    ...(projectRepos ? { projectRepos } : {}),
    ...(hookIgnored ? { hookIgnored: { exception: '!.claude/hooks/' } } : {}),
    ...(sharedHookRemoved ? { sharedHookRemoved } : {}),
    ...(outdatedRules.length ? { outdatedRules } : {}),
    ...(unfilledRepos.length ? { deliveryUnfilledRepos: unfilledRepos } : {}),
    ...(unfilled ? { deliveryUnfilled: { heading: findDeployHeading(claudeMd) } } : {}),
  };
}

/**
 * Remove the dead per-repo artifacts of the old shared-bot install model:
 * `.kando/.env` (+ example), the legacy `credentials` file, the vendored
 * `.kando/mcp/` bundle, and the bash `.kando/hooks/kando-workflow.sh`. Removes
 * the now-empty `.kando/`, and strips the `.kando/.env` line from `.gitignore`.
 * A stale `.env` holding the old shared bot password must not linger. Returns
 * the repo-relative paths removed (for logging). No-op when there's no `.kando/`.
 */
export function cleanupLegacy(target: string): string[] {
  const removed: string[] = [];
  const rmIf = (rel: string, recursive = false): void => {
    const p = join(target, rel);
    if (existsSync(p)) {
      rmSync(p, { recursive, force: true });
      removed.push(rel);
    }
  };
  rmIf('.kando/.env');
  rmIf('.kando/.env.example');
  rmIf('.kando/credentials');
  rmIf('.kando/mcp', true);
  rmIf('.kando/hooks/kando-workflow.sh');

  const hooks = join(target, '.kando', 'hooks');
  if (existsSync(hooks) && readdirSync(hooks).length === 0) rmSync(hooks, { recursive: true, force: true });
  const kando = join(target, '.kando');
  if (existsSync(kando) && readdirSync(kando).length === 0) {
    rmSync(kando, { recursive: true, force: true });
    removed.push('.kando/');
  }

  const giPath = join(target, '.gitignore');
  if (existsSync(giPath)) {
    const gi = readFileSync(giPath, 'utf8');
    const cleaned = removeGitignoreLine(gi, '.kando/.env');
    if (cleaned !== gi) writeFileSync(giPath, cleaned);
  }
  return removed;
}
