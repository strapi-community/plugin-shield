import { createLockdown } from '../src/lockdown';

const STARTED = 1_700_000_000_000;
const admins: Record<string, { id: string; email: string; issuedAt: number }> = {
  listed: { id: '1', email: 'ana@example.com', issuedAt: STARTED + 5_000 },
  older: { id: '1', email: 'ana@example.com', issuedAt: STARTED - 5_000 },
  unlisted: { id: '2', email: 'bo@example.com', issuedAt: STARTED + 5_000 },
};
const lockdown = createLockdown({
  config: {
    enabled: true,
    admins: ['ana@example.com'],
    allowRoutes: ['POST /api/payments/webhook'],
  },
  areas: {
    admin: '/admin',
    rest: '/api',
    isGraphql: ({ path }: { path: string }) => path === '/graphql',
  } as never,
  resolveAdmin: async (ctx) => admins[ctx.get('authorization').replace('Bearer ', '')] ?? null,
  startedAt: () => STARTED,
});
const decide = (request: string, token?: string) => {
  const [method, path] = request.split(' ');
  return lockdown.decide({
    method,
    path,
    state: {},
    get: (name: string) => (name === 'authorization' && token ? `Bearer ${token}` : ''),
  } as never);
};
const spellings = (request: string) => {
  const [method, path] = request.split(' ');
  return [path, path.toUpperCase(), `${path}/`, path.replace('/', '//')].map(
    (p) => `${method} ${p}`
  );
};

test.each([
  ['GET /'],
  ['GET /_health'],
  ['GET /api/articles'],
  ['HEAD /api/articles'],
  ['OPTIONS /api/articles'],
  ['GET /api/articles', 'api-token'],
  ['GET /api/caf%C3%A9%20x'],
  ['POST /api/payments/webhook'],
  ['POST /api/auth/local'],
  ['POST /api/auth/refresh'],
  ['POST /api/auth/logout'],
  ['POST /api/auth/sign-in/email'],
  ['POST /api/auth/sign-in/username'],
  ['POST /api/auth/sign-out'],
  ['POST /api/auth/two-factor/verify-totp'],
  ['GET /api/auth/get-session'],
  ['GET /api/auth/passkey/generate-authenticate-options'],
  ['POST /api/auth/logout', 'site-token'],
  ['GET /admin'],
  ['GET /admin/init'],
  ['GET /admin/connect/google'],
  ['POST /admin/logout'],
  ['POST /admin/access-token'],
  ['POST /admin/login/mfa'],
  ['POST /admin/login/mfa/webauthn/options'],
  ['POST /admin/login/mfa/webauthn'],
  ['PUT /admin/users/3', 'listed'],
  ['DELETE /content-manager/collection-types/x/1', 'listed'],
  ['POST /upload', 'listed'],
])('allows %s (%s)', async (request, token?: string) => {
  for (const spelling of spellings(request))
    expect([spelling, await decide(spelling, token)]).toEqual([spelling, 'allow']);
});

test.each([
  ['POST /api/articles'],
  ['POST /api/articles', 'api-token'],
  ['POST /api/upload'],
  ['DELETE /custom/route'],
  ['PATCH /x'],
  ['PURGE /api/articles'],
  ['POST /api/auth/local/register'],
  ['POST /api/auth/sign-up/email'],
  ['POST /api/auth/sign-in/social'],
  ['POST /api/auth/sign-in/magic-link'],
  ['GET /api/auth/callback/google'],
  ['GET /api/auth/verify-email'],
  ['GET /api/auth/oauth2/callback/x'],
  ['GET /api/auth/anything-new'],
  ['GET /api/auth/magic-link/verify'],
  ['POST /api/auth/forgot-password'],
  ['POST /api/auth/reset-password'],
  ['GET /api/auth/email-confirmation'],
  ['GET /api/connect/google'],
  ['GET /api/connect/google/callback'],
  ['GET /api/auth/google/callback'],
  ['GET /admin/users/me', 'unlisted'],
  ['GET /content-manager/collection-types/x', 'unlisted'],
  ['GET /api/articles', 'unlisted'],
  ['GET /admin/users/me', 'older'],
  ['GET /admin/users', 'api-token'],
  ['GET /content-manager/content-types', 'api-token'],
  ['POST /admin/register'],
  ['POST /admin/register-admin'],
  ['POST /admin/register-admin', 'listed'],
  ['POST /admin/users', 'listed'],
  ['GET /admin/transfer/runner/pull'],
  ['GET /admin/transfer/runner/push', 'listed'],
  ['POST /mcp'],
  ['GET /mcp', 'listed'],
])('refuses %s (%s)', async (request, token?: string) => {
  for (const spelling of spellings(request))
    expect([spelling, await decide(spelling, token)]).toEqual([spelling, 'refuse']);
});

test.each([
  ['POST /admin/login'],
  ['POST /admin/forgot-password'],
  ['POST /admin/reset-password'],
  ['POST /graphql'],
  ['GET /graphql'],
])('needs the body of %s', async (request) => {
  expect(await decide(request)).toBe('body');
});

test.each([
  'GET /api/%61uth/email-confirmation',
  'GET /admin%2Ftransfer/runner/pull',
  'GET /api/%2e%2e/x',
  'GET /api/%',
])('refuses %s, which can be read in more than one way', async (request) => {
  expect(await decide(request)).toBe('refuse');
});

test('nobody gets in when the list is empty', async () => {
  const closed = createLockdown({
    config: { enabled: true, admins: [], allowRoutes: [] },
    areas: { admin: '/admin', rest: '/api', isGraphql: () => false } as never,
    resolveAdmin: async () => admins.listed,
    startedAt: () => STARTED,
  });
  expect(
    await closed.decide({
      method: 'GET',
      path: '/admin/users/me',
      state: {},
      get: () => 'Bearer listed',
    } as never)
  ).toBe('refuse');
});
