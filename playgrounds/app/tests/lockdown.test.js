'use strict';

const fs = require('fs');
const os = require('os');
const {
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  login,
  nextSecond,
  logs,
} = require('./helpers/strapi');

const ON = { SHIELD_LOCKDOWN: 'true', SHIELD_LOCKDOWN_ADMINS: ADMIN.email };
const OTHER = { email: 'bo@example.com', password: 'Password456', firstname: 'Bo' };
let strapi;
const restart = async (env = {}, shield = {}) => {
  await stop({ keepDb: true });
  strapi = await start({ keepDb: true, env, shield });
};
const me = (token) => agent().get('/admin/users/me').set('authorization', `Bearer ${token}`);
const gql = (query) => agent().post('/graphql').send({ query });
const signIn = ({ email, password }, url = '/admin/login') =>
  agent().post(url).send({ email, password });

beforeEach(async () => {
  strapi = await start();
  await createFirstAdmin();
  const superAdmin = await strapi.db
    .query('admin::role')
    .findOne({ where: { code: 'strapi-super-admin' } });
  await strapi
    .service('admin::user')
    .create({ ...OTHER, lastname: 'B', isActive: true, roles: [superAdmin.id] });
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  for (const action of ['find', 'create']) {
    await strapi.db
      .query('plugin::users-permissions.permission')
      .create({ data: { action: `api::article.article.${action}`, role: role.id } });
  }
});
afterEach(() => stop());

test('only listed admins get in, public reads stay up, and turning it off restores everything', async () => {
  const before = await login();
  await restart(ON, { mode: 'observe' });
  expect(logs().some(({ text }) => text === 'shield active (mode: protect, lockdown: on)')).toBe(
    true
  );

  // Refused by the lockdown, or by Strapi because the session is gone.
  expect([401, 403]).toContain((await me(before)).status);
  await nextSecond();
  const token = await login();
  expect((await me(token)).status).toBe(200);
  expect((await signIn(OTHER)).status).toBe(403);
  expect(
    (await agent().post(`/admin/login?email=${OTHER.email}&password=${OTHER.password}`).send({}))
      .status
  ).toBe(403);
  expect((await agent().post('/admin/forgot-password').send({ email: OTHER.email })).status).toBe(
    403
  );
  expect((await agent().post('/admin/forgot-password').send({ email: ADMIN.email })).status).toBe(
    204
  );
  await strapi.db
    .query('admin::user')
    .update({ where: { id: 2 }, data: { resetPasswordToken: 'theirs' } });
  expect(
    (
      await agent()
        .post('/admin/reset-password')
        .send({ resetPasswordToken: 'theirs', password: 'Password789' })
    ).status
  ).toBe(403);

  expect((await agent().get('/api/articles')).status).toBe(200);
  expect(
    (
      await agent()
        .post('/api/articles')
        .send({ data: { title: 'x' } })
    ).status
  ).toBe(403);
  expect((await gql('{ articles { title } }')).body.data.articles).toEqual([]);
  expect((await gql('mutation { createArticle(data: { title: "x" }) { title } }')).status).toBe(
    403
  );
  expect(
    (await gql('mutation { login(input: { identifier: "x", password: "y" }) { jwt } }')).status
  ).not.toBe(403);
  expect((await gql('{ broken')).status).toBe(403);
  expect(
    logs().filter(
      ({ level, text }) => level === 'http' && /^POST \/api\/articles \(\d+ ms\) 403$/.test(text)
    )
  ).toHaveLength(1);

  // A restart in the middle does not log the owner out again.
  await restart(ON);
  expect((await me(token)).status).toBe(200);

  await restart();
  expect((await signIn(OTHER)).status).toBe(200);
  expect(
    (
      await agent()
        .post('/api/articles')
        .send({ data: { title: 'x' } })
    ).status
  ).toBe(201);

  // The next lockdown starts from the beginning.
  await restart(ON);
  expect([401, 403]).toContain((await me(token)).status);
});

test('uploads are refused before anything is written, and a broken check refuses', async () => {
  await restart(ON);
  const dir = fs.mkdtempSync(`${os.tmpdir()}/shield-`);
  const old = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  const res = await agent()
    .post('/api/upload')
    .attach('files', Buffer.alloc(200_000), 'a.txt')
    .catch((error) => error);
  process.env.TMPDIR = old ?? '';
  if (old === undefined) delete process.env.TMPDIR;
  if (res.status) expect(res.status).toBe(403);
  expect(fs.readdirSync(dir)).toEqual([]);
  fs.rmSync(dir, { recursive: true });

  await nextSecond();
  const token = await login();
  strapi.db.query = () => {
    throw new Error('down');
  };
  strapi.plugin('shield').service('runtime').get().now = () => Date.now() + 60_000;
  const { status } = await agent()
    .post('/admin/reset-password')
    .send({ resetPasswordToken: 'x', password: 'Password789' });
  expect(status).toBe(403);
  void token;
});

test('another server that is not in lockdown does not weaken this one', async () => {
  const before = await login();
  await restart(ON);
  const { state } = strapi.plugin('shield').service('runtime').get();
  await state.meta.set('lockdownStartedAt', null);
  expect([401, 403]).toContain((await me(before)).status);
  await nextSecond();
  expect((await me(await login())).status).toBe(200);
  expect(state.meta.get('lockdownStartedAt')).toBeNull();
});

test('an empty list lets nobody in', async () => {
  await restart({ SHIELD_LOCKDOWN: 'true' });
  expect((await signIn(ADMIN)).status).toBe(403);
});

test('no request can create an admin, whichever way it takes, but the server itself can', async () => {
  await restart(ON);
  const create = (email) =>
    strapi.service('admin::user').create({ email, firstname: 'N', isActive: true, roles: [] });
  await expect(strapi.requestContext.run({}, () => create('new@example.com'))).rejects.toThrow();
  expect(await strapi.db.query('admin::user').count({ where: { email: 'new@example.com' } })).toBe(
    0
  );
  await expect(create('cli@example.com')).resolves.toMatchObject({ email: 'cli@example.com' });
});
