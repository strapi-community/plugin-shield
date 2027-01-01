import { containment, createSensitiveSteps } from '../src/containment';

const step = createSensitiveSteps(
  { admin: '/admin' } as never,
  { asked: (_ctx: unknown, adminId: string) => (adminId === 'reader' ? 201 : 200) } as never
);
const request = (method: string, path: string, body: unknown = {}) =>
  ({ method, path, state: {}, request: { body } }) as never;

test.each([
  ['POST', '/admin/api-tokens'],
  ['POST', '/admin/api-tokens/1/regenerate'],
  ['PUT', '/admin/admin-tokens/1'],
  ['GET', '/admin/api-tokens/1'],
  ['GET', '/admin/admin-tokens/1'],
  ['POST', '/admin/transfer/tokens'],
  ['POST', '/admin/webhooks'],
  ['POST', '/ADMIN//users/'],
  ['PUT', '/admin/users/2'],
  ['DELETE', '/admin/users/2'],
  ['PUT', '/admin/roles/1/permissions'],
  ['PUT', '/users-permissions/roles/1'],
  ['PUT', '/users-permissions/advanced'],
  ['PUT', '/end-users/roles/abc'],
  ['PUT', '/end-users/settings'],
  ['PUT', '/admin/providers/options'],
  ['POST', '/admin/mfa/enrol'],
  ['POST', '/admin/mfa/disable'],
  ['POST', '/admin/mfa/users/2/reset'],
  ['PUT', '/admin/security-settings'],
])('%s %s is a sensitive step', (method, path) => {
  expect(step(request(method, path), '1')).toBe(true);
});

test.each([
  ['GET', '/admin/api-tokens'],
  ['GET', '/admin/users/me'],
  ['GET', '/admin/roles'],
  ['POST', '/admin/mfa/reauth'],
  ['POST', '/admin/mfa/notices/seen'],
  ['POST', '/admin/logout'],
  ['POST', '/content-manager/collection-types/api::article.article'],
  ['GET', '/admin/users'],
])('%s %s is not', (method, path) => {
  expect(step(request(method, path), '1')).toBe(false);
});

test('changing your own name is not one, changing your email or password is', () => {
  expect(step(request('PUT', '/admin/users/me', { firstname: 'A' }), '1')).toBe(false);
  expect(step(request('PUT', '/admin/users/me', { email: 'x@y.z' }), '1')).toBe(true);
  expect(step(request('PUT', '/admin/users/me', { password: 'x' }), '1')).toBe(true);
});

test('anything after a large amount of data has been read is one', () => {
  expect(step(request('GET', '/content-manager/collection-types/x'), '1')).toBe(false);
  expect(step(request('GET', '/content-manager/collection-types/x'), 'reader')).toBe(true);
});

test('a login from before the account was cut off or restored stays dead', async () => {
  const at = 1_700_000_000_500;
  const rule = (issuedAt: number, byBody = false) =>
    containment(
      {
        config: { mode: 'protect', rules: { accountTakeover: { action: 'contain' } } },
        strapi: { sessionManager: () => {} },
        state: { get: () => ({ epoch: 1, validFrom: at }) },
        now: () => at + 1_000,
      } as never,
      { admin: '/admin' } as never,
      {
        resolveAdmin: async () => (byBody ? null : { id: '1', email: 'a@b.c', issuedAt }),
        readToken: (token: unknown) => (token === 'old' ? { id: '1', issuedAt } : null),
      },
      { usable: true, isKnown: () => true, remember: () => {} },
      { asked: () => 0 } as never
    );
  const before = (issuedAt: number) => rule(issuedAt).before!(request('GET', '/admin/users/me'));
  await expect(before(at - 60_000)).rejects.toMatchObject({ status: 401 });
  await expect(before(1_700_000_000_000)).rejects.toMatchObject({ status: 401 }); // The same second.
  await expect(before(at + 5_000)).resolves.toBeUndefined();

  // Those versions also trade an old token for a new one, sent in the body.
  const renew = (issuedAt: number) =>
    rule(issuedAt, true).before!(request('POST', '/admin/renew-token', { token: 'old' }));
  await expect(renew(at - 60_000)).rejects.toMatchObject({ status: 401 });
  await expect(renew(at + 5_000)).resolves.toBeUndefined();
});
