import { describe, expect, it } from 'vitest';
import * as rank from './rank.js';
import vectors from './rank.vectors.json';

// rank.vectors.json is a verbatim copy of kando's
// infra/lambda/api/__tests__/rank.vectors.json, generated there from the original
// rank.ts. If this fails, the MCP would sort tickets differently from the board:
// fix rank.ts, or copy the new file over after a change to the original.
describe('rank.ts agrees with the board', () => {
  it('has vectors for every exported function', () => {
    expect(Object.keys(vectors).sort()).toEqual(Object.keys(rank).sort());
  });

  it.each(vectors.rankBetween)('rankBetween($a, $b) is $result', ({ a, b, result }) => {
    expect(rank.rankBetween(a, b)).toBe(result);
  });
});
