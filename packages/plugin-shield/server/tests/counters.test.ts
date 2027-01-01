import { inspect } from 'node:util';

import { createCounters } from '../src/core/counters';

const MINUTE = 60_000;
let time = 0;
const now = () => time;
beforeEach(() => {
  time = 1_000_000_000;
});

test('counts hits within the window', () => {
  const counters = createCounters({ now });
  const seen = Array.from({ length: 10 }, () => counters.hit('a', 10 * MINUTE));
  expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(counters.get('a', 10 * MINUTE)).toBe(10);
  expect(counters.get('b', 10 * MINUTE)).toBe(0);
});

test('forgets hits older than the window, gradually', () => {
  const counters = createCounters({ now });
  counters.hit('a', 10 * MINUTE);
  time += 6 * MINUTE;
  expect(counters.hit('a', 10 * MINUTE)).toBe(2);
  time += 5 * MINUTE;
  expect(counters.get('a', 10 * MINUTE)).toBe(1);
  time += 60 * MINUTE;
  expect(counters.get('a', 10 * MINUTE)).toBe(0);
});

test('distinct ignores repeats, forgets old members and stops at the limit', () => {
  const counters = createCounters({ now, maxMembers: 5 });
  expect(['x', 'y', 'x', 'x'].map((m) => counters.distinct('a', m, 10 * MINUTE))).toEqual([
    1, 2, 2, 2,
  ]);
  time += 11 * MINUTE;
  expect(counters.distinct('a', 'z', 10 * MINUTE)).toBe(1);
  for (let i = 0; i < 100; i += 1) counters.distinct('a', `m${i}`, 10 * MINUTE);
  expect(counters.distinct('a', 'last', 10 * MINUTE)).toBe(5);
});

test('memory stays bounded and the most recent keys survive', () => {
  const counters = createCounters({ now });
  for (let i = 0; i < 50_000; i += 1) counters.hit(`key-${i}`, MINUTE);
  expect(counters.size()).toBe(10_000);
  expect(counters.hit('key-49999', MINUTE)).toBe(2);
  expect(counters.hit('key-0', MINUTE)).toBe(1);
});

test('members are limited in total as well', () => {
  const counters = createCounters({ now, maxTotalMembers: 1_000 });
  for (let key = 0; key < 100; key += 1)
    for (let i = 0; i < 100; i += 1) counters.distinct(`read:${key}`, `m${i}`, MINUTE);
  const members = [...counters.entries().get('read')!.values()].map((e) => e.members?.size ?? 0);
  expect(members.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(1_000);
  expect(counters.distinct('read:99', 'm0', MINUTE)).toBe(100);
});

test('one kind of key cannot push out another', () => {
  const counters = createCounters({ now, maxKeys: 100 });
  counters.hit('login:ana', MINUTE);
  for (let i = 0; i < 1000; i += 1) counters.hit(`read:${i}`, MINUTE);
  expect(counters.hit('login:ana', MINUTE)).toBe(2);
});

test('reading a counter keeps it', () => {
  const counters = createCounters({ now, maxKeys: 3 });
  counters.hit('a:1', MINUTE);
  counters.hit('a:2', MINUTE);
  counters.hit('a:3', MINUTE);
  counters.get('a:1', MINUTE);
  counters.hit('a:4', MINUTE);
  expect([counters.get('a:1', MINUTE), counters.get('a:2', MINUTE)]).toEqual([1, 0]);
});

test('a long key takes no more memory than a short one', () => {
  const counters = createCounters({ now });
  counters.hit(`read:${'x'.repeat(100_000)}`, MINUTE);
  expect(inspect(counters.entries(), { depth: 10, maxStringLength: null }).length).toBeLessThan(
    500
  );
});

test('never holds a raw member', () => {
  const counters = createCounters({ now });
  counters.distinct('a', 's3cret', MINUTE);
  expect(inspect(counters.entries(), { depth: 10, showHidden: true })).not.toContain('s3cret');
});
