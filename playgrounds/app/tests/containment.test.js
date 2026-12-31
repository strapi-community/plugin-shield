'use strict';

const {
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  advance,
  nextSecond,
  shieldEvents,
} = require('./helpers/strapi');

const MINUTE = 60_000;
const OTHER = { email: 'owner@example.com', password: 'Owner12345', firstname: 'Olga' };
let strapi;
let known;
let address = 0;
const from = (request) =>
  request.set('x-forwarded-for', `203.0.${(address += 1) >> 8}.${address % 256}`);
const signIn = async (client, { email, password } = ADMIN) => {
  const res = await from(client.post('/admin/login')).send({ email, password });
  const token = res.body.data?.accessToken ?? res.body.data?.token;
  return {
    status: res.status,
    call: (method, url, body) => {
      const request = from(client[method](url)).set('authorization', `Bearer ${token}`);
      return body ? request.send(body) : request;
    },
  };
};
const guess = async (times, email = ADMIN.email) => {
  for (let i = 0; i < times; i += 1)
    await from(agent().post('/admin/login')).send({ email, password: `Wrong${i}x` });
};
const takeovers = () => shieldEvents().filter(({ rule }) => rule === 'accountTakeover');
const userOf = (email) => strapi.db.query('admin::user').findOne({ where: { email } });
const token = (name) => ({ name, description: '', type: 'full-access', lifespan: null });

/** Versions with two-factor login ask an admin who changes a password for their own. */
const restoreBody = () => ({
  isActive: true,
  password: 'Restored123',
  ...(strapi.services['admin::mfa'] ? { currentPassword: OTHER.password } : {}),
});

const boot = async (shield) => {
  strapi = await start({ shield });
  await createFirstAdmin();
  known = agent();
};
afterEach(() => stop());

test('a takeover is cut off at the first sensitive step, even for the only Super Admin', async () => {
  await boot();
  const own = await signIn(known);
  const mine = await own.call('post', '/admin/api-tokens', token('old'));
  await guess(10);
  // The admin keeps working in the browser they always use.
  expect((await own.call('post', '/admin/api-tokens', token('during'))).status).toBe(201);
  expect(takeovers()).toEqual([]);

  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  expect(intruder.status).toBe(200);
  expect(takeovers()).toEqual([expect.objectContaining({ level: 'urgent', outcome: 'none' })]);
  expect((await intruder.call('get', '/admin/users/me')).status).toBe(200);

  const step = await intruder.call('post', '/admin/api-tokens', token('evil'));
  expect(step.status).toBe(403);
  expect(step.text).not.toMatch(/shield|takeover|contain/i);
  expect(await strapi.db.query('admin::api-token').findOne({ where: { name: 'evil' } })).toBeNull();
  expect(takeovers().at(-1)).toMatchObject({
    level: 'urgent',
    outcome: 'contained',
    account: { email: ADMIN.email },
  });
  expect(takeovers().at(-1).nextStep).toContain('SHIELD_RELEASE');

  expect((await intruder.call('get', '/admin/users/me')).status).toBe(401);
  expect((await signIn(agent())).status).toBe(400);
  expect((await signIn(known)).status).toBe(400);
  await from(agent().post('/admin/forgot-password')).send({ email: ADMIN.email });
  const user = await userOf(ADMIN.email);
  expect([user.isActive, user.resetPasswordToken]).toEqual([false, null]);
  expect(user.password).toMatch(/^\$2/);

  // Tokens this account made in the last 24 hours stop working, and are still there.
  const tokens = await strapi.db
    .query('admin::api-token')
    .findMany({ where: { name: ['old', 'during'] } });
  expect(tokens).toHaveLength(2);
  for (const { expiresAt } of tokens)
    expect(new Date(expiresAt).getTime()).toBeLessThanOrEqual(Date.now());
  expect(
    (await agent().get('/api/articles').set('authorization', `Bearer ${mine.body.data.accessKey}`))
      .status
  ).toBe(401);
});

test('another Super Admin restores the account, and it starts clean', async () => {
  await boot();
  const superAdmin = await strapi.db
    .query('admin::role')
    .findOne({ where: { code: 'strapi-super-admin' } });
  await strapi
    .service('admin::user')
    .create({ ...OTHER, lastname: 'O', isActive: true, roles: [superAdmin.id] });
  const owner = await signIn(agent(), OTHER);
  const theirs = await owner.call('post', '/admin/api-tokens', token('theirs'));

  await guess(10);
  advance(11 * MINUTE);
  const attacker = agent();
  const intruder = await signIn(attacker);
  expect(
    (await intruder.call('put', `/admin/users/me`, { email: 'evil@example.com' })).status
  ).toBe(403);
  const { id, isActive } = await userOf(ADMIN.email);
  expect(isActive).toBe(false);
  expect(
    (
      await agent()
        .get('/api/articles')
        .set('authorization', `Bearer ${theirs.body.data.accessKey}`)
    ).status
  ).not.toBe(401);

  expect((await owner.call('put', `/admin/users/${id}`, restoreBody())).status).toBe(200);
  await nextSecond();
  const back = await signIn(agent(), { email: ADMIN.email, password: 'Restored123' });
  expect(back.status).toBe(200);
  expect((await back.call('post', '/admin/api-tokens', token('fresh'))).status).toBe(201);
  expect((await signIn(attacker)).status).toBe(400);
});

test('copying data page by page is stopped too, in whatever order', async () => {
  await boot();
  for (let i = 0; i < 110; i += 1)
    await strapi.documents('api::article.article').create({ data: { title: `t${i}` } });
  await guess(10);
  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  const statuses = [];
  for (const query of [
    'pageSize=100',
    'pageSize=100&_sort=title:DESC',
    'page=1&pageSize=99',
    '_q=t&pageSize=100',
  ]) {
    const res = await intruder.call(
      'get',
      `/content-manager/collection-types/api::article.article?${query}`
    );
    statuses.push(res.status);
    if (res.status === 200) expect(res.body.results).toHaveLength(100);
  }
  // Versions without sessions already answer the last one as logged out.
  expect(statuses.slice(0, 3)).toEqual([200, 200, 403]);
  expect([401, 403]).toContain(statuses[3]);
});

test('copying everything in one request is stopped before anything is sent', async () => {
  await boot();
  for (let i = 0; i < 30; i += 1)
    await strapi.documents('api::article.article').create({ data: { title: `t${i}` } });
  await guess(10);
  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  const list = '/content-manager/collection-types/api::article.article';
  const res = await intruder.call('get', `${list}?limit=1000`);
  expect([res.status, res.body.results]).toEqual([403, undefined]);
  expect(takeovers().at(-1)).toMatchObject({ outcome: 'contained' });
});

test('when cutting off fails, the step is refused and the next one tries again', async () => {
  await boot();
  await guess(10);
  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  const auth = strapi.service('admin::auth');
  const hash = jest.spyOn(auth, 'hashPassword').mockRejectedValueOnce(new Error('down'));
  expect((await intruder.call('post', '/admin/api-tokens', token('evil'))).status).toBe(403);
  expect(takeovers().at(-1)).toMatchObject({ level: 'urgent', outcome: 'none' });
  // What could be done is done: the account is off, and only its old password is still there.
  expect((await userOf(ADMIN.email)).isActive).toBe(false);
  hash.mockRestore();
  expect([401, 403]).toContain(
    (await intruder.call('post', '/admin/api-tokens', token('evil'))).status
  );
  expect((await userOf(ADMIN.email)).isActive).toBe(false);
  expect(takeovers().at(-1)).toMatchObject({ outcome: 'contained' });
});

test('a suspicion noted by another server counts at once', async () => {
  await boot();
  const intruder = await signIn(agent());
  const { id } = await userOf(ADMIN.email);
  const now = Date.now();
  await strapi.db.query('strapi::shield-state').deleteMany({ where: { key: `account:${id}` } });
  await strapi.db.query('strapi::shield-state').create({
    data: {
      key: `account:${id}`,
      value: { value: { epoch: 5, attackAt: now, suspiciousAt: now } },
    },
  });
  expect((await intruder.call('post', '/admin/api-tokens', token('evil'))).status).toBe(403);
});

test('steps sent at the same moment are all refused', async () => {
  await boot();
  for (let i = 0; i < 110; i += 1)
    await strapi.documents('api::article.article').create({ data: { title: `t${i}` } });
  await guess(10);
  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  const list = '/content-manager/collection-types/api::article.article?pageSize=100';
  const reads = await Promise.all(
    Array.from({ length: 8 }, (_v, i) => intruder.call('get', `${list}&page=1&x=${i}`))
  );
  expect(reads.filter(({ status }) => status === 200).length).toBeLessThanOrEqual(2);
  const steps = await Promise.all(
    Array.from({ length: 6 }, (_v, i) =>
      intruder.call('post', '/admin/api-tokens', token(`evil${i}`))
    )
  );
  expect(steps.filter(({ status }) => status === 201)).toEqual([]);
  expect(
    await strapi.db.query('admin::api-token').count({ where: { name: { $startsWith: 'evil' } } })
  ).toBe(0);
});

test('a stranger alone can never get an admin cut off', async () => {
  await boot();
  await guess(60);
  for (let i = 0; i < 30; i += 1)
    await agent().get('/api/articles?filters[createdBy][password][$gt]=a');
  for (let i = 0; i < 10; i += 1)
    await from(agent().post('/admin/forgot-password')).send({ email: ADMIN.email });
  await from(agent().post('/admin/api-tokens')).send(token('x'));
  expect((await userOf(ADMIN.email)).isActive).toBe(true);
  expect(takeovers()).toEqual([]);
});

test('without an attack before it, a new browser may do anything', async () => {
  await boot();
  await guess(9);
  const fresh = await signIn(agent());
  expect((await fresh.call('post', '/admin/api-tokens', token('ok'))).status).toBe(201);
  expect(takeovers()).toEqual([]);
});

test.each([[{ mode: 'observe' }], [{ rules: { accountTakeover: { action: 'none' } } }]])(
  'with %j it only reports',
  async (shield) => {
    await boot(shield);
    await guess(10);
    advance(11 * MINUTE);
    const intruder = await signIn(agent());
    expect((await intruder.call('post', '/admin/api-tokens', token('evil'))).status).toBe(201);
    expect((await userOf(ADMIN.email)).isActive).toBe(true);
    expect(
      takeovers().every(({ outcome, level }) => outcome === 'none' && level === 'urgent')
    ).toBe(true);
    expect(takeovers()).toHaveLength(2);
  }
);

test('opening the admin panel after an attack does not cut the admin off', async () => {
  await boot();
  await guess(10);
  advance(11 * MINUTE);
  const owner = await signIn(agent());
  const urls = [
    '/admin/users/me',
    '/admin/users/me/permissions',
    '/content-manager/init',
    '/content-manager/content-types',
    '/content-manager/components',
    '/content-manager/content-types-settings',
    '/content-manager/content-types/api::article.article/configuration',
  ];
  const statuses = new Set();
  for (let load = 0; load < 12; load += 1)
    for (const url of urls) statuses.add((await owner.call('get', url)).status);
  expect([...statuses]).toEqual([200]);
  expect((await userOf(ADMIN.email)).isActive).toBe(true);
  expect(shieldEvents().filter(({ rule }) => rule === 'bulkRead')).toEqual([]);
  expect(takeovers()).toHaveLength(1);
  expect(takeovers()[0].nextStep).toMatch(/used before/);
});

test('an invited admin keeps the browser they registered in, also long after the installation', async () => {
  await boot();
  const role = await strapi.db.query('admin::role').findOne({ where: { code: 'strapi-editor' } });
  const invited = await strapi
    .service('admin::user')
    .create({ email: 'ina@example.com', firstname: 'Ina', roles: [role.id] });
  advance(8 * 24 * 60 * MINUTE);
  const browser = agent();
  const password = 'Invited123';
  const res = await from(browser.post('/admin/register')).send({
    registrationToken: invited.registrationToken,
    userInfo: { firstname: 'Ina', lastname: 'I', password },
  });
  expect(res.status).toBe(200);
  await guess(10, 'ina@example.com');
  expect((await signIn(browser, { email: 'ina@example.com', password })).status).toBe(200);
  expect((await signIn(agent(), { email: 'ina@example.com', password })).status).toBe(400);
});

test('after a cut-off that partly failed, restoring the account does not revive the old login', async () => {
  await boot();
  const superAdmin = await strapi.db
    .query('admin::role')
    .findOne({ where: { code: 'strapi-super-admin' } });
  await strapi
    .service('admin::user')
    .create({ ...OTHER, lastname: 'O', isActive: true, roles: [superAdmin.id] });
  const owner = await signIn(agent(), OTHER);
  await guess(10);
  advance(11 * MINUTE);
  const browser = agent();
  const intruder = await signIn(browser);
  jest
    .spyOn(strapi.service('admin::auth'), 'hashPassword')
    .mockRejectedValueOnce(new Error('down'));
  const sessions = strapi.sessionManager?.('admin');
  if (sessions) {
    const original = strapi.sessionManager;
    let calls = 0;
    const failOnce = Object.assign((origin) => {
      const real = original(origin);
      return Object.assign(Object.create(real), {
        invalidateRefreshToken: (...args) =>
          (calls += 1) === 1
            ? Promise.reject(new Error('down'))
            : real.invalidateRefreshToken(...args),
      });
    }, original);
    jest.spyOn(Object.getPrototypeOf(strapi), 'sessionManager', 'get').mockReturnValue(failOnce);
  }
  expect((await intruder.call('post', '/admin/api-tokens', token('evil'))).status).toBe(403);

  const { id } = await userOf(ADMIN.email);
  const restore = restoreBody();
  expect((await owner.call('put', `/admin/users/${id}`, restore)).status).toBe(200);
  expect((await intruder.call('get', '/admin/users/me')).status).toBe(401);
  expect((await intruder.call('post', '/admin/api-tokens', token('evil'))).status).toBe(401);
  if (sessions) expect((await from(browser.post('/admin/access-token'))).status).toBe(401);
  expect((await userOf(ADMIN.email)).isActive).toBe(true);
});
