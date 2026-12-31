import { createCounters } from '../src/core/counters';
import {
  Answer,
  createPipeline,
  loadStrapiErrors,
  Refusal,
  strapiError,
} from '../src/core/pipeline';

const strapi = { log: { error: vi.fn() }, config: { get: () => ({}) } } as never;
const run = (rule: object, next = async () => {}) => {
  const ctx = { status: 404, body: undefined } as never as { status: number; body: unknown };
  const pipeline = createPipeline({ strapi, counters: createCounters({ now: Date.now }) }, [
    { name: 'x', ...rule },
  ]);
  return { ctx, done: pipeline(ctx as never, next) };
};

test('without access to the error classes, the answer is written out the same way', async () => {
  loadStrapiErrors(strapi);
  const error = strapiError('ForbiddenError', 'Forbidden');
  expect(error).toBeInstanceOf(Answer);
  const next = vi.fn();
  const { ctx, done } = run(
    {
      before: () => {
        throw error;
      },
    },
    next
  );
  await done;
  expect(next).not.toHaveBeenCalled();
  expect(ctx).toMatchObject({
    status: 403,
    body: {
      data: null,
      error: { status: 403, name: 'ForbiddenError', message: 'Forbidden', details: {} },
    },
  });
});

test('a refusal throws its error, and any other error from a rule does not stop the request', async () => {
  const refused = new Error('refused');
  await expect(
    run({
      before: () => {
        throw new Refusal(refused);
      },
    }).done
  ).rejects.toBe(refused);
  const next = vi.fn();
  await run(
    {
      before: () => {
        throw new Error('bug');
      },
      after: () => {
        throw new Error('bug');
      },
    },
    next
  ).done;
  expect(next).toHaveBeenCalledTimes(1);
});

test('an error of Strapi reaches the caller unchanged, after the rules have seen it', async () => {
  const failure = new Error('from Strapi');
  const after = vi.fn();
  await expect(
    run({ after }, async () => {
      throw failure;
    }).done
  ).rejects.toBe(failure);
  expect(after).toHaveBeenCalledWith(expect.anything(), failure);
});

test('a broken rule is logged without the text of its error, which can hold what was sent', async () => {
  const error = vi.fn();
  const failure = Object.assign(new Error("select * where email = 'ana@example.com'"), {
    code: 'SQLITE_BUSY',
  });
  const pipeline = createPipeline(
    { strapi: { log: { error } } as never, counters: createCounters({ now: Date.now }) },
    [
      {
        name: 'x',
        before: () => {
          throw failure;
        },
      },
    ]
  );
  await pipeline({} as never, async () => {});
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0][0]).toContain('SQLITE_BUSY');
  expect(error.mock.calls[0][0]).not.toContain('ana@example.com');
});
