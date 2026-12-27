import { z } from 'zod';
import { KandoError } from '../graphql.js';
import { type Gql, type ToolHost, toolText, resolveBoardId } from './read.js';
import { resolveReleaseId } from '../resolve.js';
import { GET_BOARD, CREATE_TAG, NEXT_TASK, NEXT_TASK_BLOCK, LOOP_PREVIEW } from '../operations.js';
import { DEFAULT_TAGS, excludeTags, unblockingTags, type TagNames } from '../tags.js';

const ROLE_COLORS: Partial<Record<keyof TagNames, { colorBg: string; colorText: string }>> = {
  claude: { colorBg: '#FFF1E0', colorText: '#B76E00' }, // orange
  humanNeeded: { colorBg: '#FCE7F3', colorText: '#BE185D' }, // pink
  refined: { colorBg: '#E3F6EA', colorText: '#1F845A' }, // green
};

/** Colours by ROLE, looked up through the configured tag names (src/tags.ts). */
export function pickTagColors(
  name: string,
  tags: TagNames = DEFAULT_TAGS,
): { colorBg: string; colorText: string } {
  const lower = name.toLowerCase();
  for (const role of Object.keys(ROLE_COLORS) as Array<keyof TagNames>) {
    if (tags[role].toLowerCase() === lower) return ROLE_COLORS[role]!;
  }
  return { colorBg: '#EEF0F2', colorText: '#5C6B7A' };
}

/**
 * The loop's tag lists come from `../tags.ts` (one central definition, KDO-180).
 * `UNBLOCKING_TAGS` stays exported for the default roles: `pending-ship` stops
 * blocking dependents right away (KDO-104/KDO-106) while `human-needed` keeps
 * blocking — a stall is not finished work.
 */
export const UNBLOCKING_TAGS = unblockingTags(DEFAULT_TAGS);

/** An older backend refusing the block request — not a domain error, not an outage. */
function rejectsBlock(e: unknown): boolean {
  return (
    e instanceof KandoError &&
    (e.raw ?? []).some((m) => /NextTaskBlockInput|releaseId|releaseName|argument\b.*\bblock\b/.test(m))
  );
}

interface BlockArg {
  boardKey?: string;
  releaseId?: string | null;
  release?: string;
}

/** `release` (a NAME, all get_ticket shows) becomes the `releaseId` the wire takes. */
async function wireBlock(gql: Gql, { release, ...block }: BlockArg) {
  if (release === undefined) return block;
  if (!block.boardKey) throw new KandoError('block.release needs block.boardKey.', 'BAD_INPUT');
  const boardId = await resolveBoardId(gql, block.boardKey);
  const bc = (await gql(GET_BOARD, { boardId })).getBoard;
  return { ...block, releaseId: resolveReleaseId(bc, release) };
}

// No `botEmail`: KDO-99 selects against the CALLER's identity server-side, so
// "assigned to a human" is "assigned to someone other than me" without this
// server looking a bot member up by email first.
export function registerLoopTools(server: ToolHost, gql: Gql, tags: TagNames = DEFAULT_TAGS) {
  server.registerTool(
    'ensure_tag',
    {
      description:
        "Ensure a board tag exists by name, creating it (fixed colors) if it doesn't exist yet. " +
        'Apply tags to tickets by NAME with update_ticket.',
      inputSchema: { board: z.string(), name: z.string() },
    },
    async ({ board, name }) => {
      const boardId = await resolveBoardId(gql, board);
      const data = await gql(GET_BOARD, { boardId });
      const existing = (data.getBoard.tags ?? []).find(
        (t: any) => (t.name ?? '').toLowerCase() === name.toLowerCase(),
      );
      if (existing) return toolText({ tag: existing.name, created: false });
      const { colorBg, colorText } = pickTagColors(name, tags);
      const d = await gql(CREATE_TAG, { boardId, name, colorBg, colorText });
      return toolText({ tag: d.createTag.tag.name, created: true });
    },
  );

  server.registerTool(
    'next_task',
    {
      description:
        'Return the next workable ticket over one or more targets (board keys, or KEY-N stories/subtasks), or {none:true}. ' +
        'Pass `targets` to select over several boards TOGETHER: all candidates of all targets are ranked at once, ' +
        'and a blocker on other boards counts (a KSU ticket waiting on a KDO ticket comes after it). `target` ' +
        '(single) still works. `requireTag` serves only tickets carrying that tag (a subtask counts when its story ' +
        'does) — the loop always passes the refined tag. ' +
        'Selection happens in Kando (KDO-99), so every consumer gets the same answer: subtasks of a STARTED ' +
        'container story first — one with a subtask past the first column, incl. Done — then standalone ' +
        'stories, then subtasks of untouched containers. Skips Done, snoozed, blocked (an unresolved ' +
        'blockedBy dependency, including one inherited from the container story), tickets assigned to ' +
        'someone else, and the human-needed / pending-ship tags. pending-ship marks a ticket the autonomous ' +
        'loop has finished and parked on its branch awaiting a batched deploy; the loop clears it once the ' +
        'batch ships. pending-ship also no longer blocks its dependents: a ticket carrying it counts as a ' +
        'resolved blocker, so a subtask and the dependent subtask waiting on it land in the same batch and ' +
        'the container story ships whole, instead of the dependent silently never being served. Work units ' +
        'are standalone stories and subtasks, never a container story. ' +
        'With `block` the order is block by block, a block being one board plus one release (no release is a block ' +
        'of its own per board): the running block is served first, and the result names its releaseId/releaseName ' +
        '(both omitted without a release). An older Kando ignores block order; the result then says blocks:false.',
      inputSchema: {
        target: z.string().optional().describe('one board key/id, or a ticket KEY-N'),
        targets: z.array(z.string()).optional().describe('several board keys / KEY-N, selected over jointly'),
        requireTag: z.string().optional().describe('only serve tickets carrying this tag name'),
        block: z
          .object({
            boardKey: z.string().optional().describe('board of the running block, the KEY of its KEY-N'),
            releaseId: z.string().nullable().optional().describe('releaseId of the last result; omit for none'),
            release: z.string().optional().describe('release name instead of releaseId'),
          })
          .optional()
          .describe('block order: {} on the first call, then the running block'),
      },
    },
    async ({ target, targets, requireTag, block }) => {
      const list_ = targets && targets.length ? targets : target ? [target] : [];
      if (!list_.length) {
        throw new KandoError('next_task needs a `target` or a non-empty `targets` list.', 'BAD_INPUT');
      }
      const label = list_.join(', ');
      // Outside the try: its errors are about the block, not the targets.
      const blockVar = block && (await wireBlock(gql, block));
      let list: any[];
      let flags: { blocks?: false } = {};
      try {
        const vars: Record<string, unknown> = {
          ...(targets && targets.length ? { targets } : { target }),
          excludeTags: excludeTags(tags),
          unblockingTags: unblockingTags(tags),
          ...(requireTag ? { requireTag } : {}),
        };
        let data: any;
        let oldBackend = false;
        if (blockVar) {
          try {
            data = await gql(NEXT_TASK_BLOCK, { ...vars, block: blockVar });
          } catch (e) {
            if (!rejectsBlock(e)) throw e;
            oldBackend = true;
          }
        }
        data ??= await gql(NEXT_TASK, vars);
        list = data.nextTask ?? [];
        // The loop has to know that this order was not block by block.
        if (oldBackend) flags = { blocks: false };
      } catch (e) {
        // BAD_INPUT's table message is write-shaped ("that didn't save"), which
        // is wrong on a read. The server does not say which of the two causes
        // it was, so name both.
        if (e instanceof KandoError && e.token === 'BAD_INPUT') {
          throw new KandoError(
            `next_task could not use the target "${label}": it is either archived (restore it with ` +
              'unarchive_ticket) or not a board key / KEY-N ticket id.',
            'BAD_INPUT',
          );
        }
        throw e;
      }
      const top = list[0];
      if (!top) return toolText({ none: true, ...flags });
      return toolText({
        ticket: top.ticket ?? null,
        // The wire says STORY/SUBTASK; this tool has always said story/subtask.
        kind: String(top.kind).toLowerCase(),
        id: top.id,
        ...(top.storyId ? { storyId: top.storyId } : {}),
        columnId: top.columnId,
        title: top.title,
        ...(top.releaseId ? { releaseId: top.releaseId, releaseName: top.releaseName ?? null } : {}),
        ...flags,
      });
    },
  );

  server.registerTool(
    'loop_preview',
    {
      description:
        'The numbers of one autonomous loop over the same targets/parameters as next_task, plus `since` ' +
        '(loop start). Returns five buckets, each {count, tickets:[KEY-N]}: done (entered the last column since ' +
        '`since`), working (a middle column, assigned to the caller), planned (workable now, or blocked only by ' +
        'tickets inside the targets), pendingShip and humanNeeded (by the configured tag names).',
      inputSchema: {
        targets: z.array(z.string()).describe('board keys / KEY-N, as for next_task'),
        since: z.string().describe('ISO datetime the loop started'),
        requireTag: z.string().optional().describe('count only tickets carrying this tag name'),
      },
    },
    async ({ targets, since, requireTag }) => {
      const vars = {
        targets,
        since,
        excludeTags: excludeTags(tags),
        unblockingTags: unblockingTags(tags),
        ...(requireTag ? { requireTag } : {}),
        pendingShipTag: tags.pendingShip,
        humanNeededTag: tags.humanNeeded,
      };
      return toolText((await gql(LOOP_PREVIEW, vars)).loopPreview);
    },
  );
}
