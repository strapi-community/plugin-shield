import { createBrowsers } from '../src/core/browser';
import { createIdentity } from '../src/core/identity';

const strapi = (config: Record<string, unknown> = {}) =>
  ({
    config: {
      get: (key: string, fallback?: unknown) =>
        ({
          'admin.auth.secret': 's',
          'admin.absoluteUrl': 'https://cms.test/admin',
          'server.absoluteUrl': 'https://cms.test',
          ...config,
        })[key] ?? fallback,
    },
  }) as never;

/** Carries the cookies from one request to the next, as a browser does. */
const jar = () => {
  const values = new Map<string, string>();
  const set = vi.fn((name: string, value: string) => void values.set(name, value));
  return {
    values,
    set,
    ctx: {
      request: { secure: true },
      cookies: { get: (name: string) => values.get(name), set },
    } as never,
  };
};
const epochs: Record<string, number> = {};
const state = { get: (id: string) => ({ epoch: epochs[id] ?? 0 }) } as never;

test('a remembered browser is known for that admin only', () => {
  const browsers = createBrowsers({ strapi: strapi(), state });
  const { ctx, set } = jar();
  expect(browsers.isKnown(ctx, '1')).toBe(false);
  browsers.remember(ctx, '1');
  expect([browsers.isKnown(ctx, '1'), browsers.isKnown(ctx, '2')]).toEqual([true, false]);
  expect(set).toHaveBeenCalledWith(
    'strapi_admin_browser',
    expect.any(String),
    expect.objectContaining({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
    })
  );
});

test('one browser can hold several admins, up to 5', () => {
  const browsers = createBrowsers({ strapi: strapi(), state });
  const { ctx } = jar();
  for (const id of ['1', '2', '3', '4', '5', '6']) browsers.remember(ctx, id);
  expect(['1', '2', '6'].map((id) => browsers.isKnown(ctx, id))).toEqual([false, true, true]);
  browsers.remember(ctx, '6');
  expect(browsers.isKnown(ctx, '2')).toBe(true);
});

test('a changed cookie, another secret or a raised epoch makes it unknown', () => {
  const browsers = createBrowsers({ strapi: strapi(), state });
  const { ctx, values } = jar();
  browsers.remember(ctx, '9');
  expect(
    createBrowsers({ strapi: strapi({ 'admin.auth.secret': 'x' }), state }).isKnown(ctx, '9')
  ).toBe(false);
  epochs['9'] = 1;
  expect(browsers.isKnown(ctx, '9')).toBe(false);
  epochs['9'] = 0;
  const [name, value] = [...values][0];
  values.set(
    name,
    value.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))
  );
  expect(browsers.isKnown(ctx, '9')).toBe(false);
  values.set(name, '~~..~'.repeat(5000));
  expect(browsers.isKnown(ctx, '9')).toBe(false);
});

test.each([
  [{}, true],
  [{ 'admin.absoluteUrl': 'https://admin.test' }, false],
  [{ 'admin.serveAdminPanel': false }, false],
  [{ 'admin.auth.secret': undefined }, false],
])('with %j the browser check is usable: %s', (config, usable) => {
  expect(createBrowsers({ strapi: strapi(config), state }).usable).toBe(usable);
});

const request = (authorization?: string) => ({ get: () => authorization ?? '' }) as never;

test('finds the admin behind a session, and reads the email once', async () => {
  const findOne = vi.fn(async () => ({ email: 'Ana@Example.com' }));
  const app = {
    sessionManager: () => ({
      validateAccessToken: (token: string) =>
        token === 'good'
          ? { isValid: true, payload: { userId: '7', iat: 100 } }
          : { isValid: false },
    }),
    db: { query: () => ({ findOne }) },
  };
  const { resolveAdmin } = createIdentity({ strapi: app as never, now: Date.now });
  expect(await resolveAdmin(request('Bearer good'))).toEqual({
    id: '7',
    email: 'ana@example.com',
    issuedAt: 100_000,
  });
  await resolveAdmin(request('bearer good'));
  expect(findOne).toHaveBeenCalledTimes(1);
  expect(await resolveAdmin(request('Bearer other'))).toBeNull();
  expect(await resolveAdmin(request())).toBeNull();
});

test('works on versions without sessions', async () => {
  const app = {
    service: () => ({ decodeJwtToken: () => ({ isValid: true, payload: { id: 7, iat: 100 } }) }),
    db: { query: () => ({ findOne: async () => ({ email: 'ana@example.com' }) }) },
  };
  const { resolveAdmin } = createIdentity({ strapi: app as never, now: Date.now });
  expect(await resolveAdmin(request('Bearer x'))).toEqual({
    id: '7',
    email: 'ana@example.com',
    issuedAt: 100_000,
  });
});
