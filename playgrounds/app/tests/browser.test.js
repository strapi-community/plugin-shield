'use strict';

const {
  ADMIN,
  start,
  stop,
  agent,
  advance,
  createFirstAdmin,
  login,
  logs,
} = require('./helpers/strapi');

const COOKIE = 'strapi_admin_browser';
const cookieOf = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(COOKIE));
const me = (token, client = agent()) =>
  client.get('/admin/users/me').set('authorization', `Bearer ${token}`);
afterEach(() => stop());

test('admins get the cookie at login, or on the next request when they were already in', async () => {
  const strapi = await start();
  await createFirstAdmin();
  const loginRes = await agent()
    .post('/admin/login')
    .send({ email: ADMIN.email, password: ADMIN.password });
  const cookie = cookieOf(loginRes);
  expect(cookie).toMatch(/httponly/i);
  expect(cookie).toMatch(/samesite=lax/i);

  const token = await login();
  const client = agent();
  expect(cookieOf(await me(token, client))).toBeDefined();
  expect(cookieOf(await me(token, client))).toBeUndefined();

  const { state } = strapi.plugin('shield').service('runtime').get();
  const { id } = await strapi.db.query('admin::user').findOne({ where: { email: ADMIN.email } });
  await state.update(String(id), { suspiciousAt: Date.now() });
  expect(cookieOf(await me(token))).toBeUndefined();

  expect(
    cookieOf(await agent().get('/admin/init').set('authorization', 'Bearer nonsense'))
  ).toBeUndefined();
  expect(cookieOf(await agent().get('/api/articles'))).toBeUndefined();
});

test('a session never turns a browser into a known one during an attack, or long after the plugin arrived', async () => {
  const strapi = await start();
  await createFirstAdmin();
  const token = await login();
  const { state } = strapi.plugin('shield').service('runtime').get();
  const { id } = await strapi.db.query('admin::user').findOne({ where: { email: ADMIN.email } });
  await state.update(String(id), { attackAt: Date.now() });
  expect(cookieOf(await me(token))).toBeUndefined();
  advance(8 * 24 * 60 * 60_000);
  const later = await agent()
    .post('/admin/login')
    .send({ email: ADMIN.email, password: ADMIN.password });
  expect(cookieOf(await me(later.body.data.accessToken ?? later.body.data.token))).toBeUndefined();
});

test('changing the password forgets every browser but the one that did it', async () => {
  await start();
  await createFirstAdmin();
  const mine = agent();
  const other = agent();
  const credentials = { email: ADMIN.email, password: ADMIN.password };
  const { body } = await mine.post('/admin/login').send(credentials);
  await other.post('/admin/login').send(credentials);
  const token = body.data.accessToken ?? body.data.token;
  const changed = await mine
    .put('/admin/users/me')
    .set('authorization', `Bearer ${token}`)
    .send({ firstname: 'Ada', currentPassword: ADMIN.password, password: 'NewPassword123' });
  expect(changed.status).toBe(200);
  const again = { email: ADMIN.email, password: 'NewPassword123' };
  expect(cookieOf(await mine.post('/admin/login').send(again))).toBeUndefined();
  expect(cookieOf(await other.post('/admin/login').send(again))).toBeDefined();
});

test('an admin panel on another domain is announced at startup', async () => {
  await start({ admin: { url: 'https://admin.example.com' } });
  expect(
    logs().filter(({ level, text }) => level === 'warn' && text.includes('another domain'))
  ).toHaveLength(1);
});
