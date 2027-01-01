import { createCounters } from '../src/core/counters';
import {
  countLists,
  createRecordCounter,
  countRecords,
  filtersIn,
  holdsRecords,
  partialTests,
} from '../src/rules/reads';

const fields = (filters: unknown) => partialTests(filters).map(({ field }) => field);

test.each([
  '$startsWith',
  '$contains',
  '$notContains',
  '$notContainsi',
  '$gt',
  '$between',
  '$somethingNew',
  'startsWith',
  'notContainsi',
])('%s tests part of a value', (operator) => {
  expect(fields({ title: { [operator]: 'ab' } })).toEqual(['title']);
  expect(fields({ $or: [{ author: { name: { $not: { [operator]: ['ab'] } } } }] })).toEqual([
    'author.name',
  ]);
});

test.each(['$eq', '$eqi', '$ne', '$nei', '$in', '$notIn', '$null', 'eq', 'in'])(
  '%s does not',
  (operator) => {
    expect(fields({ title: { [operator]: 'ab' } })).toEqual([]);
  }
);

test('dates, numbers and empty values are what pages normally send', () => {
  for (const value of ['2026-01-01', '2026-01-01T10:00:00.000Z', '12', '1.5', '']) {
    expect(fields({ a: { $gt: value } })).toEqual([]);
  }
});

test('finds filters wherever they are in a query', () => {
  const inner = { name: { $gt: 'a' } };
  expect(
    filtersIn({
      filters: { a: 1 },
      a: { b: { filters: inner, c: { filters: inner } } },
    })
  ).toHaveLength(3);
});

test("GraphQL names are the caller's to choose, so any list in an answer counts", () => {
  expect(countLists([1, 2])).toBe(2);
  expect(countLists({ x: [1, 2, 3], pageInfo: { y: 1 } })).toBe(3);
  expect(countLists({ x: { y: [1] } })).toBe(1);
  expect(countLists(null)).toBe(0);
});

test('counts records in every shape Strapi answers with', () => {
  expect(countRecords([1, 2])).toBe(2);
  expect(countRecords({ data: [1, 2] })).toBe(2);
  expect(countRecords({ results: [1], pagination: {} })).toBe(1);
  expect(countRecords({ nodes: [1, 2, 3], pageInfo: {} })).toBe(3);
  expect(countRecords({ data: { results: [1, 2] } })).toBe(2);
  expect(countRecords(null)).toBe(0);
});

test('lists asked for at the same moment count for the limit, not as data that was read', () => {
  const counters = createCounters({ now: Date.now });
  const records = createRecordCounter({ counters });
  const request = () =>
    ({
      path: '/content-manager/collection-types/x',
      query: { pageSize: '100' },
      state: {},
    }) as never;
  const open = [request(), request(), request()];
  expect(open.map((ctx) => records.asked(ctx, '1'))).toEqual([100, 200, 300]);
  expect(records.asked(open[0], '1')).toBe(300);
  expect(open.map((ctx) => records.read(ctx, '1', 10))).toEqual([10, 20, 30]);
  expect(records.asked(request(), '1')).toBe(130);
});

test.each([
  { limit: '1000' },
  { start: '100', limit: '100' },
  { pageSize: ['100', '100'] },
  { page: ['1', '2'], pageSize: '10' },
  { pageSize: 'all' },
  { pageSize: '-1' },
  { pagination: { limit: '1000' } },
])('a list asked for in a way the panel never does counts as everything: %j', (query) => {
  const records = createRecordCounter({ counters: createCounters({ now: Date.now }) });
  const ctx = { path: '/content-manager/collection-types/x', query, state: {} } as never;
  expect(records.asked(ctx, '1')).toBe(10_000);
});

test('a filter that is both deep and wide costs little time and memory', () => {
  const leaves = Object.fromEntries(
    Array.from({ length: 10_000 }, (_v, i) => [`f${i}`, { startsWith: `v${i}` }])
  );
  let filters: Record<string, unknown> = leaves;
  for (let i = 0; i < 10_000; i += 1) filters = { [`d${i}`]: filters };
  const start = performance.now();
  const found = partialTests(filters);
  expect(performance.now() - start).toBeLessThan(1_000);
  expect(found.length).toBeLessThanOrEqual(1_000);
  expect(Math.max(...found.map(({ field }) => field.length))).toBeLessThan(200);
});

test.each([
  ['/content-manager/collection-types/api::article.article', true],
  ['/content-manager/collection-types/api::article.article/abc', true],
  ['/admin/users', true],
  ['/admin/users/1', true],
  ['/admin/users/me', false],
  ['/admin/users/me/permissions', false],
  ['/content-manager/relations/api::a.a/abc/author?page=1&pageSize=5', true],
  ['/content-manager/relations/api::a.a/author?pageSize=10&_q=a', true],
  ['/content-manager/relations/api::a.a/author?pageSize=100', true],
  ['/content-manager/relations/api::a.a/author?page=2&pageSize=10', true],
  ['/content-manager/init', false],
  ['/content-manager/content-types', false],
  ['/content-manager/content-types-settings', false],
  ['/content-manager/components', false],
  ['/content-manager/content-types/api::article.article/configuration', false],
])('%s holds records: %s', (url, expected) => {
  const [path, search] = url.split('?');
  const query = Object.fromEntries(new URLSearchParams(search));
  expect(holdsRecords({ admin: '/admin' }, { path, query, state: {} } as never)).toBe(expected);
});

test.each([
  ['page=1&pageSize=5', 5, 1],
  ['page=1&pageSize=10&idsToOmit[0]=1', 10, 1],
  ['', 10, 1],
  ['page=2&pageSize=10', 10, 10],
  ['page=1&pageSize=100', 100, 100],
  ['page=1&pageSize=-1', 5_000, 5_000],
  ['page=-1&pageSize=10', 10, 10],
  ['pageSize=', 25, 25],
])('a page of relations with "%s" and %i entries weighs %i', (search, entries, weight) => {
  const records = createRecordCounter({ counters: createCounters({ now: Date.now }) });
  const query = Object.fromEntries(new URLSearchParams(search));
  const ctx = { path: '/content-manager/relations/api::a.a/author', query, state: {} } as never;
  records.asked(ctx, '1');
  expect(records.read(ctx, '1', entries)).toBe(weight);
});

test('many short pages of relations add up, also before they are answered', () => {
  const records = createRecordCounter({ counters: createCounters({ now: Date.now }) });
  const path = '/content-manager/relations/api::a.a/author';
  const asked = Array.from({ length: 201 }, () =>
    records.asked({ path, query: { pageSize: '10' }, state: {} } as never, '1')
  );
  expect(asked.at(-1)).toBe(201);
});

test.each(['14:35', '14:35:12', '9:05:12.000'])('a time of day such as %s is no test', (now) => {
  expect(partialTests({ opensAt: { $lte: now }, closesAt: { $gt: now } })).toEqual([]);
});
