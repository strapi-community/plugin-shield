import type { Context } from 'koa';

import { callerOf, signedInAdmin } from '../core/caller';
import type { GraphqlReader } from '../core/graphql';
import { pathOf } from '../core/paths';
import { succeeded, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import type { Runtime } from '../runtime';

const TEN_MINUTES = 10 * 60_000;
const HOUR = 60 * 60_000;

/** Operators that compare whole values. Any other, known or not, tests a part of one. */
const EXACT = new Set(['eq', 'eqi', 'ne', 'nei', 'in', 'notIn', 'null', 'notNull']);
const LOGIC = new Set(['and', 'or', 'not']);
/** GraphQL writes operators without the `$`, where they can only be told apart by name. */
const KNOWN_PARTIAL =
  /^(startsWith|startsWithi|endsWith|endsWithi|contains|containsi|notContains|notContainsi|gt|gte|lt|lte|between)$/;
/** Never reached by a request that fits in an address or in the budget of the GraphQL check. */
const MAX_NODES = 200_000;

/** Such as 14:35 or 14:35:12.000. */
const TIME = /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/;
/** Pages compare with the current date or time, or the last id they showed, new on every request. */
const isPlain = (value: string) =>
  value === '' ||
  !Number.isNaN(Number(value)) ||
  TIME.test(value) ||
  /^\d{4}-\d{2}(-\d{2})?([T ].*)?$/.test(value);

const MAX_TESTS = 1_000;

/** The way to a field. A link to the step before, as a copy of it all would grow with the depth. */
interface Path {
  name: string;
  parent?: Path;
}
/** Only the end of it, which is enough to tell fields apart. */
const lastNames = (path: Path | undefined) => {
  const names: string[] = [];
  for (let at = path; at && names.length < 10; at = at.parent) names.unshift(at.name.slice(0, 100));
  return names.join('.').slice(-150);
};

/** The fields a filter tests partially, with the values it tests them against. */
export const partialTests = (filters: unknown): { field: string; value: string }[] => {
  const found: { field: string; value: string }[] = [];
  const queue: { node: unknown; path?: Path; isPartial: boolean }[] = [
    { node: filters, isPartial: false },
  ];
  for (
    let steps = 0;
    queue.length > 0 && steps < MAX_NODES && found.length < MAX_TESTS;
    steps += 1
  ) {
    const { node, path, isPartial } = queue.pop()!;
    if (typeof node === 'string') {
      if (isPartial && !isPlain(node)) found.push({ field: lastNames(path), value: node });
    } else if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) {
        const name = key.replace(/^\$/, '');
        const isIndex = /^\d+$/.test(key);
        const isNeutral = isIndex || LOGIC.has(name) || EXACT.has(name);
        const isOperator = key.startsWith('$') || isNeutral || KNOWN_PARTIAL.test(key);
        queue.push({
          node: child,
          path: isOperator ? path : { name: key, parent: path },
          isPartial: isPartial || (isOperator && !isNeutral),
        });
      }
    }
  }
  return found;
};

/** Every `filters` object in a query. */
export const filtersIn = (query: unknown): unknown[] => {
  const found: unknown[] = [];
  const queue = [query];
  for (let steps = 0; queue.length > 0 && steps < MAX_NODES; steps += 1) {
    const node = queue.pop();
    if (node === null || typeof node !== 'object') continue;
    for (const [key, child] of Object.entries(node)) {
      if (key === 'filters') found.push(child);
      else queue.push(child);
    }
  }
  return found;
};

/** How many records an answer holds: a list, or an object with a list one or two levels down. */
export const countRecords = (body: unknown, depth = 2): number => {
  if (Array.isArray(body)) return body.length;
  if (body === null || typeof body !== 'object' || depth === 0) return 0;
  const { data, results, nodes } = body as Record<string, unknown>;
  return [data, results, nodes].reduce<number>(
    (sum, value) => sum + countRecords(value, depth - 1),
    0
  );
};

/** The same for GraphQL, where the caller names the parts of the answer: any list counts. */
export const countLists = (value: unknown, depth = 2): number => {
  if (Array.isArray(value)) return value.length;
  if (value === null || typeof value !== 'object' || depth === 0) return 0;
  return Object.values(value).reduce<number>((sum, child) => sum + countLists(child, depth - 1), 0);
};

const RESERVED = Symbol('shield.reserved');
const RELATIONS = '/content-manager/relations/';
/**
 * Opening an entry loads the first few of each of its relations. Those pages count as one record
 * each: little for someone who writes, and still a lot for a script that walks through them.
 */
const isShortRelation = (ctx: Context) => {
  const { page = '1', pageSize = '10' } = ctx.query;
  return pathOf(ctx).startsWith(RELATIONS) && page === '1' && /^([1-9]|10)$/.test(String(pageSize));
};

const EVERYTHING = 10_000;
/** How many records a list was asked for. Strapi knows more ways to ask than the panel uses. */
const expectedRecords = (query: Context['query']) => {
  const { page = '1', pageSize = '10' } = query;
  const isUsual =
    [page, pageSize].every((value) => typeof value === 'string' && /^[1-9]\d*$/.test(value)) &&
    !['limit', 'start', 'pagination'].some((name) => name in query);
  return isUsual ? Math.min(Number(pageSize), EVERYTHING) : EVERYTHING;
};

/**
 * Whether the admin panel gets entries or people from here. Not its settings and permissions,
 * which come from nearby addresses and are long lists too: it loads those every time it opens.
 */
export const holdsRecords = ({ admin }: Pick<Areas, 'admin'>, ctx: Context) => {
  const path = pathOf(ctx);
  return (
    path.startsWith('/content-manager/collection-types/') ||
    path.startsWith(RELATIONS) ||
    path === `${admin}/users` ||
    (path.startsWith(`${admin}/users/`) && /^\d+$/.test(path.slice(`${admin}/users/`.length)))
  );
};

/**
 * The records an admin reads from lists in the panel within 10 minutes. What a request asks for
 * is counted before the answer, so that many at once cannot get past a limit. It is kept apart
 * from what was really read, or a panel that loads a few short lists together looks like a copy.
 */
export const createRecordCounter = ({ counters }: Pick<Runtime, 'counters'>) => {
  const readKey = (adminId: string) => `admin-records:${adminId}`;
  const askedKey = (adminId: string) => `admin-records-asked:${adminId}`;
  type Reserved = Record<symbol, number | undefined>;

  return {
    /** Everything read so far, and everything asked for right now, this request included. */
    asked(ctx: Context, adminId: string): number {
      const state = ctx.state as Reserved;
      if (state[RESERVED] === undefined) {
        state[RESERVED] = isShortRelation(ctx) ? 1 : expectedRecords(ctx.query);
        counters.hit(askedKey(adminId), TEN_MINUTES, state[RESERVED]);
      }
      const open = Math.max(0, counters.get(askedKey(adminId), TEN_MINUTES));
      return counters.get(readKey(adminId), TEN_MINUTES) + open;
    },
    /** Settles a request that was answered, and returns what was really read. */
    read(ctx: Context, adminId: string, count: number): number {
      const state = ctx.state as Reserved;
      if (state[RESERVED]) counters.hit(askedKey(adminId), TEN_MINUTES, -state[RESERVED]);
      state[RESERVED] = 0;
      return counters.hit(readKey(adminId), TEN_MINUTES, isShortRelation(ctx) ? 1 : count);
    },
  };
};
export type RecordCounter = ReturnType<typeof createRecordCounter>;

export const reads = (
  runtime: Runtime,
  areas: Areas,
  graphqlOf: GraphqlReader,
  recordsOf: RecordCounter
): Rule => {
  const { config, counters, dispatcher } = runtime;
  const { patternedReads, bulkRead } = config.rules;
  const users = `${areas.rest}/users`.replace('//', '/');

  const checkPattern = (ctx: Context, filters: unknown, source: string) => {
    const tests = partialTests(filters);
    for (const { field, value } of tests) {
      const tested = counters.distinct(`pattern:${source}:${field}`, value, TEN_MINUTES);
      // No page tests this many in one request. It would otherwise be a way to hide some.
      if (tested < patternedReads.threshold && tests.length < MAX_TESTS) continue;
      dispatcher.report({
        rule: 'patternedReads',
        level: 'warning',
        outcome: 'none',
        field,
        ...describe(ctx),
        message:
          'The same field was tested against many different partial values. This is how hidden values are read out one character at a time, and also how a busy search box looks.',
        nextStep:
          'If this is not a search on your site, check who may filter on this field, and make it private if it should not be public.',
      });
      return;
    }
  };

  const checkUsers = (ctx: Context, records: number) => {
    if (records === 0) return;
    if (counters.hit(`users:${callerOf(ctx)}`, HOUR, records) <= bulkRead.records) return;
    dispatcher.report({
      rule: 'bulkRead',
      level: 'warning',
      outcome: 'none',
      ...describe(ctx),
      message: `One caller has read more than ${bulkRead.records} site user records within an hour.`,
      nextStep: 'Check which role or API token may list users, and whether it needs to.',
    });
  };

  return {
    name: 'reads',
    async after(ctx, error) {
      // A refused request tells the caller nothing.
      if (!succeeded(ctx, error)) return;

      const isRead = ctx.method === 'GET' || ctx.method === 'HEAD';
      const admin = signedInAdmin(ctx);
      const path = pathOf(ctx);
      if (admin && isRead && holdsRecords(areas, ctx)) {
        // A single entry is a record too.
        const count = Math.max(1, countRecords(ctx.body));
        const records = recordsOf.read(ctx, admin.id, count);
        const page = JSON.stringify([ctx.query.page, ctx.query.pageSize]);
        const pages =
          ctx.query.page === undefined
            ? 0
            : counters.distinct(`pages:${admin.id}:${path}`, page, TEN_MINUTES);
        if (records > bulkRead.records || pages >= bulkRead.threshold)
          dispatcher.report({
            rule: 'bulkRead',
            level: 'warning',
            outcome: 'none',
            account: admin,
            ...describe(ctx),
            message:
              'An admin has read an unusual amount of data from lists in the admin panel within 10 minutes.',
            nextStep: 'Ask them whether they are copying this data. A script can also cause this.',
          });
      }

      if (areas.isRest(ctx) && isRead) {
        for (const filters of filtersIn(ctx.query)) checkPattern(ctx, filters, path);
        if (path === users) checkUsers(ctx, countRecords(ctx.body));
      } else if (areas.isGraphql(ctx)) {
        let listsUsers = false;
        for (const operation of (await graphqlOf(ctx))?.operations ?? []) {
          if (operation.type !== 'query' || !operation.runs) continue;
          for (const { field, value } of operation.filters)
            checkPattern(ctx, value, `graphql.${field}`);
          listsUsers ||= operation.rootFields.some(({ name }) =>
            /^(usersPermissionsUsers|endUsers)/.test(name)
          );
        }
        if (listsUsers && typeof ctx.body === 'string') {
          // A list for a batch. The names are the caller's to choose, so every list counts.
          const answers = [JSON.parse(ctx.body)].flat() as { data?: Record<string, unknown> }[];
          const values = answers.flatMap(({ data }) => Object.values(data ?? {}));
          checkUsers(
            ctx,
            values.reduce<number>((sum, value) => sum + countLists(value), 0)
          );
        }
      }
    },
  };
};
