import { describe, it, expect, vi } from 'vitest';
import { pickTagColors, registerLoopTools, UNBLOCKING_TAGS } from './loop.js';
import { KandoError } from '../graphql.js';
import type { ToolHost } from './read.js';

function capture() {
  const tools: Record<string, (args: any) => Promise<any>> = {};
  const configs: Record<string, any> = {};
  const host: ToolHost = {
    registerTool(name, c, cb) {
      tools[name] = cb;
      configs[name] = c;
      return undefined;
    },
  };
  return { host, tools, configs };
}

describe('pickTagColors', () => {
  it('gives claude orange and human-needed pink, else slate', () => {
    expect(pickTagColors('claude')).toEqual({ colorBg: '#FFF1E0', colorText: '#B76E00' });
    expect(pickTagColors('Human-Needed')).toEqual({ colorBg: '#FCE7F3', colorText: '#BE185D' });
    expect(pickTagColors('refined')).toEqual({ colorBg: '#E3F6EA', colorText: '#1F845A' });
    expect(pickTagColors('whatever')).toEqual({ colorBg: '#EEF0F2', colorText: '#5C6B7A' });
  });
});

describe('ensure_tag', () => {
  it('returns the existing tag id when the tag already exists (no create)', async () => {
    const gql = vi.fn(async (q: string) => {
      if (q.includes('myBoards')) return { myBoards: [{ id: 'b1', key: 'TSK' }] };
      if (q.includes('getBoard')) return { getBoard: { tags: [{ id: 't-claude', name: 'claude' }] } };
      throw new Error('unexpected op');
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    const res = JSON.parse((await tools.ensure_tag({ board: 'TSK', name: 'claude' })).content[0].text);
    // Acks by NAME: callers apply tags by name now, so an id would be dead weight.
    expect(res).toEqual({ tag: 'claude', created: false });
    expect(gql).not.toHaveBeenCalledWith(expect.stringContaining('createTag'), expect.anything());
  });

  it('creates the tag with the mapped colors when missing', async () => {
    const gql = vi.fn(async (q: string) => {
      if (q.includes('myBoards')) return { myBoards: [{ id: 'b1', key: 'TSK' }] };
      if (q.includes('getBoard')) return { getBoard: { tags: [] } };
      if (q.includes('createTag')) return { createTag: { tag: { id: 't-new', name: 'human-needed' } } };
      throw new Error('unexpected op');
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    const res = JSON.parse((await tools.ensure_tag({ board: 'TSK', name: 'human-needed' })).content[0].text);
    expect(res).toEqual({ tag: 'human-needed', created: true });
    expect(gql).toHaveBeenCalledWith(expect.stringContaining('createTag'), {
      boardId: 'b1',
      name: 'human-needed',
      colorBg: '#FCE7F3',
      colorText: '#BE185D',
    });
  });
});


describe('next_task description', () => {
  it('tells the caller that a started container is drained before standalone stories', () => {
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    const d: string = configs.next_task.description;
    // All three tiers must be named, in order — this string is what Claude reads at runtime.
    expect(d).toMatch(/started/i);
    expect(d).toMatch(/untouched/i);
    const started = d.search(/started container/i);
    const standalone = d.search(/standalone stories/i);
    const untouched = d.search(/untouched container/i);
    expect(started).toBeGreaterThan(-1);
    expect(standalone).toBeGreaterThan(started);
    expect(untouched).toBeGreaterThan(standalone);
  });

  it('names every exclusion it applies, pending-ship included', () => {
    // The skip list is the description's contract. Omitting pending-ship leaves a
    // caller unable to explain why a ticket it can see is never handed back.
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    const d: string = configs.next_task.description;
    for (const skipped of ['Done', 'snoozed', 'human-needed', 'pending-ship']) {
      expect(d).toContain(skipped);
    }
  });

  it('explains that pending-ship no longer blocks dependents, so a subtask and its dependent batch together', () => {
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    const d: string = configs.next_task.description;
    expect(d).toMatch(/pending-ship.{0,200}(no longer|not).{0,40}block/is);
  });
});

describe('UNBLOCKING_TAGS', () => {
  it('is exactly pending-ship — human-needed marks a real stall, not finished work, so it must never unblock', () => {
    expect(UNBLOCKING_TAGS).toEqual(['pending-ship']);
    expect(UNBLOCKING_TAGS).not.toContain('human-needed');
  });
});

describe('next_task', () => {
  const entry = {
    ticket: 'TSK-6',
    kind: 'SUBTASK',
    id: 'sub1',
    storyId: 's5',
    columnId: 'c1',
    title: 'E-1',
  };

  const stub = (data: any) => {
    const calls: Array<{ query: string; variables: any }> = [];
    const gql = vi.fn(async (query: string, variables: any) => {
      calls.push({ query, variables });
      return data;
    });
    return { calls, gql };
  };

  it("asks the server, passing the target and the loop's own exclude tags", async () => {
    const { calls, gql } = stub({ nextTask: [entry] });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    await tools.next_task({ target: 'TSK' });

    expect(calls).toHaveLength(1);
    expect(calls[0].query).toContain('nextTask');
    expect(calls[0].variables).toEqual({
      target: 'TSK',
      excludeTags: ['human-needed', 'pending-ship'],
      unblockingTags: ['pending-ship'],
    });
  });

  it('returns the first entry with kind lowercased — the contract the loop reads', async () => {
    const { gql } = stub({ nextTask: [entry] });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    const out = JSON.parse((await tools.next_task({ target: 'TSK-5' })).content[0].text);
    expect(out).toEqual({
      ticket: 'TSK-6',
      kind: 'subtask',
      id: 'sub1',
      storyId: 's5',
      columnId: 'c1',
      title: 'E-1',
    });
  });

  it('omits storyId for a standalone story', async () => {
    const { gql } = stub({
      nextTask: [{ ticket: 'TSK-1', kind: 'STORY', id: 's1', storyId: null, columnId: 'c1', title: 'A' }],
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    const out = JSON.parse((await tools.next_task({ target: 'TSK' })).content[0].text);
    expect(out.kind).toBe('story');
    expect(out).not.toHaveProperty('storyId');
  });

  it('an empty list is {none:true} — nothing workable in that target', async () => {
    const { gql } = stub({ nextTask: [] });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    const out = JSON.parse((await tools.next_task({ target: 'TSK' })).content[0].text);
    expect(out).toEqual({ none: true });
  });

  it('re-raises BAD_INPUT with a read-shaped message naming both causes', async () => {
    const gql = vi.fn(async () => {
      throw new KandoError("That didn't save — a value isn't valid.", 'BAD_INPUT');
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    // The server cannot say WHICH, so the message names both — still far more
    // useful than the write-shaped generic ("the change was not saved").
    await expect(tools.next_task({ target: 'TSK-9' })).rejects.toThrow(/archived|board key/i);
    await expect(tools.next_task({ target: 'TSK-9' })).rejects.not.toThrow(/didn't save/i);
  });

  it('lets any other error through untouched', async () => {
    const gql = vi.fn(async () => {
      throw new KandoError('The bot lacks permission on this board.', 'UNAUTHORIZED');
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    await expect(tools.next_task({ target: 'TSK' })).rejects.toThrow(/permission/i);
  });
});

describe('next_task — multi-target, requireTag (KDO-180)', () => {
  const entry = { ticket: 'KSU-1', kind: 'STORY', id: 's1', storyId: null, columnId: 'c1', title: 'A' };
  const stub = () => {
    const calls: Array<{ query: string; variables: any }> = [];
    const gql = vi.fn(async (query: string, variables: any) => {
      calls.push({ query, variables });
      return { nextTask: [entry] };
    });
    return { calls, gql };
  };

  it('sends all targets as ONE joint selection, plus requireTag', async () => {
    const { calls, gql } = stub();
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    const out = JSON.parse(
      (await tools.next_task({ targets: ['KSU', 'KDO'], requireTag: 'refined' })).content[0].text,
    );
    expect(out.ticket).toBe('KSU-1');
    expect(calls).toHaveLength(1);
    expect(calls[0].variables).toEqual({
      targets: ['KSU', 'KDO'],
      excludeTags: ['human-needed', 'pending-ship'],
      unblockingTags: ['pending-ship'],
      requireTag: 'refined',
    });
    expect(calls[0].query).toContain('requireTag');
    expect(calls[0].query).toContain('targets');
  });

  it('a single target with requireTag still works', async () => {
    const { calls, gql } = stub();
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    await tools.next_task({ target: 'KDO-173', requireTag: 'refined' });
    expect(calls[0].variables).toEqual({
      target: 'KDO-173',
      excludeTags: ['human-needed', 'pending-ship'],
      unblockingTags: ['pending-ship'],
      requireTag: 'refined',
    });
  });

  it('refuses a call with neither target nor targets', async () => {
    const { gql } = stub();
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    await expect(tools.next_task({})).rejects.toThrow(/target/i);
    await expect(tools.next_task({ targets: [] })).rejects.toThrow(/target/i);
  });

  it('describes multi-target selection and requireTag', () => {
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    const d: string = configs.next_task.description;
    expect(d).toMatch(/targets/);
    expect(d).toMatch(/requireTag/);
    expect(d).toMatch(/other boards?/i);
  });

  it('uses the configured tag names, not hard-coded ones', async () => {
    const { calls, gql } = stub();
    const { host, tools } = capture();
    registerLoopTools(host, gql as never, {
      refined: 'ready',
      claude: 'bot',
      humanNeeded: 'stuck',
      pendingShip: 'parked',
    });
    await tools.next_task({ targets: ['KDO'], requireTag: 'ready' });
    expect(calls[0].variables.excludeTags).toEqual(['stuck', 'parked']);
    expect(calls[0].variables.unblockingTags).toEqual(['parked']);
  });
});

describe('next_task — block (KDO-220)', () => {
  const entry = {
    ticket: 'TSK-1',
    kind: 'STORY',
    id: 's1',
    storyId: null,
    columnId: 'c1',
    title: 'A',
    releaseId: 'r1',
    releaseName: 'v1.2',
  };
  const run = async (args: any, answer: (query: string, variables: any) => any) => {
    const calls: Array<{ query: string; variables: any }> = [];
    const gql = vi.fn(async (query: string, variables: any) => {
      calls.push({ query, variables });
      return answer(query, variables);
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);
    const out = JSON.parse((await tools.next_task(args)).content[0].text);
    return { out, calls };
  };
  const serverError = (...raw: string[]) => new KandoError('Something went wrong', undefined, raw);

  it.each([
    ['the empty block of the first call', {}],
    ['the running block', { boardKey: 'TSK', releaseId: 'r1' }],
    ['the block without release', { boardKey: 'TSK', releaseId: null }],
  ])('passes %s through and asks for the release', async (_n, block) => {
    const { calls } = await run({ targets: ['TSK'], block }, () => ({ nextTask: [entry] }));
    expect(calls).toHaveLength(1);
    expect(calls[0].variables.block).toEqual(block);
    expect(calls[0].query).toContain('$block: NextTaskBlockInput');
    expect(calls[0].query).toMatch(/releaseId releaseName/);
  });

  it('outputs the release of the block, and omits it without one', async () => {
    const { out } = await run({ targets: ['TSK'], block: {} }, () => ({ nextTask: [entry] }));
    expect(out).toMatchObject({ releaseId: 'r1', releaseName: 'v1.2' });
    const none = await run({ targets: ['TSK'], block: {} }, () => ({
      nextTask: [{ ...entry, releaseId: null, releaseName: null }],
    }));
    expect(none.out).not.toHaveProperty('releaseId');
    expect(none.out).not.toHaveProperty('releaseName');
  });

  it('without block sends the query as before', async () => {
    const { calls } = await run({ targets: ['TSK'] }, () => ({ nextTask: [] }));
    expect(calls[0].query).not.toMatch(/\$block|NextTaskBlockInput|release/);
    expect(calls[0].variables).not.toHaveProperty('block');
  });

  it('resolves a release NAME to its id (rebuilding a lost run header)', async () => {
    const { calls } = await run({ targets: ['TSK'], block: { boardKey: 'TSK', release: 'v1.2' } }, (q) => {
      if (q.includes('myBoards')) return { myBoards: [{ id: 'b1', key: 'TSK' }] };
      if (q.includes('getBoard')) return { getBoard: { releases: [{ id: 'r1', name: 'v1.2' }] } };
      return { nextTask: [entry] };
    });
    expect(calls.at(-1)!.variables.block).toEqual({ boardKey: 'TSK', releaseId: 'r1' });
  });

  it('refuses a release name without its board', async () => {
    await expect(run({ targets: ['TSK'], block: { release: 'v1.2' } }, () => ({ nextTask: [] }))).rejects.toThrow(
      /boardKey/,
    );
  });

  // The messages an older backend answers with: graphql-js wording and AppSync's.
  it.each([
    ['graphql-js', ['Unknown type "NextTaskBlockInput".', 'Unknown argument "block" on field "Query.nextTask".']],
    ['AppSync type', ['Validation error of type UnknownType: Unknown type NextTaskBlockInput']],
    ['AppSync argument', ["Validation error of type UnknownArgument: Unknown field argument block @ 'nextTask'"]],
    [
      'AppSync field',
      ["Validation error of type FieldUndefined: Field 'releaseId' in type 'NextTask' is undefined @ 'nextTask/releaseId'"],
    ],
  ])('falls back to the old query on an older backend (%s)', async (_n, raw) => {
    const { out, calls } = await run({ targets: ['TSK'], requireTag: 'refined', block: {} }, (q) => {
      if (q.includes('$block')) throw serverError(...(raw as string[]));
      return { nextTask: [{ ...entry, releaseId: undefined, releaseName: undefined }] };
    });
    expect(out.ticket).toBe('TSK-1');
    // The loop must know that this order is not by block.
    expect(out.blocks).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[1].query).not.toMatch(/\$block|NextTaskBlockInput|release/);
    expect(calls[1].variables).toEqual({
      targets: ['TSK'],
      excludeTags: ['human-needed', 'pending-ship'],
      unblockingTags: ['pending-ship'],
      requireTag: 'refined',
    });
  });

  it('says blocks:false only after a fallback, also with nothing to do', async () => {
    const old = await run({ targets: ['TSK'], block: {} }, (q) => {
      if (q.includes('$block')) throw serverError('Unknown type "NextTaskBlockInput".');
      return { nextTask: [] };
    });
    expect(old.out).toEqual({ none: true, blocks: false });
    const current = await run({ targets: ['TSK'], block: {} }, () => ({ nextTask: [] }));
    expect(current.out).toEqual({ none: true });
  });

  it('does not fall back on a domain error or an unrelated one', async () => {
    for (const err of [new KandoError('nope', 'UNAUTHORIZED', ['UNAUTHORIZED']), serverError('Lambda timed out')]) {
      const gql = vi.fn(async () => {
        throw err;
      });
      const { host, tools } = capture();
      registerLoopTools(host, gql as never);
      await expect(tools.next_task({ targets: ['TSK'], block: {} })).rejects.toBe(err);
      expect(gql).toHaveBeenCalledTimes(1);
    }
  });

  it('describes the block parameter', () => {
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    expect(configs.next_task.description).toMatch(/block.{0,80}board plus (one )?release/is);
    expect(configs.next_task.inputSchema).toHaveProperty('block');
  });
});

describe('loop_preview (KDO-180)', () => {
  const bucket = (tickets: string[]) => ({ count: tickets.length, tickets });
  const data = {
    loopPreview: {
      done: bucket(['KDO-1']),
      working: bucket(['KDO-2']),
      planned: bucket(['KSU-3', 'KDO-4']),
      pendingShip: bucket([]),
      humanNeeded: bucket(['KSU-9']),
    },
  };

  it('asks the server for the preview with the loop tag names and returns the five buckets', async () => {
    const calls: Array<{ query: string; variables: any }> = [];
    const gql = vi.fn(async (query: string, variables: any) => {
      calls.push({ query, variables });
      return data;
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never);

    const out = JSON.parse(
      (
        await tools.loop_preview({
          targets: ['KDO', 'KSU'],
          since: '2026-12-08T00:00:00Z',
          requireTag: 'refined',
        })
      ).content[0].text,
    );
    expect(out).toEqual(data.loopPreview);
    expect(calls[0].query).toContain('loopPreview');
    expect(calls[0].variables).toEqual({
      targets: ['KDO', 'KSU'],
      since: '2026-12-08T00:00:00Z',
      excludeTags: ['human-needed', 'pending-ship'],
      unblockingTags: ['pending-ship'],
      requireTag: 'refined',
      pendingShipTag: 'pending-ship',
      humanNeededTag: 'human-needed',
    });
  });

  it('is registered with a description that names its five numbers', () => {
    const { host, configs } = capture();
    registerLoopTools(host, (async () => ({})) as never);
    const d: string = configs.loop_preview.description;
    for (const w of ['done', 'working', 'planned', 'pendingShip', 'humanNeeded']) expect(d).toContain(w);
  });
});


describe('ensure_tag colours follow the configured role names (KDO-180 review)', () => {
  const renamed = { refined: 'ready', claude: 'bot', humanNeeded: 'stuck', pendingShip: 'parked' };
  it('keys the role colours by the configured name', () => {
    expect(pickTagColors('ready', renamed)).toEqual({ colorBg: '#E3F6EA', colorText: '#1F845A' });
    expect(pickTagColors('Bot', renamed)).toEqual({ colorBg: '#FFF1E0', colorText: '#B76E00' });
    expect(pickTagColors('stuck', renamed)).toEqual({ colorBg: '#FCE7F3', colorText: '#BE185D' });
    expect(pickTagColors('refined', renamed)).toEqual({ colorBg: '#EEF0F2', colorText: '#5C6B7A' });
  });
  it('ensure_tag creates a renamed role tag with its role colour', async () => {
    const gql = vi.fn(async (q: string) => {
      if (q.includes('myBoards')) return { myBoards: [{ id: 'b1', key: 'TSK' }] };
      if (q.includes('getBoard')) return { getBoard: { tags: [] } };
      return { createTag: { tag: { id: 't', name: 'ready' } } };
    });
    const { host, tools } = capture();
    registerLoopTools(host, gql as never, renamed);
    await tools.ensure_tag({ board: 'TSK', name: 'ready' });
    expect(gql).toHaveBeenCalledWith(expect.stringContaining('createTag'), expect.objectContaining({ colorBg: '#E3F6EA' }));
  });
});
