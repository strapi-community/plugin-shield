import { changes, watchChanges } from '../src/rules/changes';

/** Strapi creates some tokens inside a transaction. On SQLite, that holds the only connection. */
test('a new token is written down after the request, never inside of it', async () => {
  const ctx = {
    method: 'POST',
    path: '/admin/transfer/tokens',
    status: 201,
    state: { user: { id: 1 }, auth: { strategy: { name: 'admin' } } },
    get: () => '',
    request: { ip: '' },
  } as never;
  let hooks: { afterCreate(event: object): Promise<void> } | undefined;
  const set = vi.fn(async () => {});
  const runtime = {
    strapi: {
      requestContext: { get: () => ctx },
      db: { lifecycles: { subscribe: (given: never) => (hooks = given) } },
    },
    dispatcher: { report: () => {} },
    state: { meta: { get: () => null, set } },
    now: () => 5,
  } as never;
  watchChanges(runtime);
  await hooks!.afterCreate({
    model: { uid: 'admin::transfer-token' },
    params: {},
    result: { id: 7 },
  });
  expect(set).not.toHaveBeenCalled();
  await changes(runtime, { admin: '/admin' } as never).after!(ctx, undefined);
  expect(set).toHaveBeenCalledWith('tokens.1', [{ uid: 'admin::transfer-token', id: 7, at: 5 }]);
});
