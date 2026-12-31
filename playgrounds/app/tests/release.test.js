'use strict';

const {
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  advance,
  logs,
  shieldEvents,
} = require('./helpers/strapi');

const MINUTE = 60_000;
const NEW = 'Restored123';
let strapi;
const linkCode = () => {
  const lines = logs().filter(({ text }) => text.includes('/auth/reset-password?code='));
  return lines.length === 1 ? /code=(\w+)/.exec(lines[0].text)[1] : lines.length;
};
const restart = async (env = {}, shield = {}) => {
  await stop({ keepDb: true });
  strapi = await start({ keepDb: true, env, shield });
};
const signIn = (password, client = agent()) =>
  client.post('/admin/login').send({ email: ADMIN.email, password });
const reset = (code, client = agent(), password = NEW) =>
  client.post('/admin/reset-password').send({ resetPasswordToken: code, password });

beforeEach(async () => {
  strapi = await start();
  await createFirstAdmin();
  const { id } = await strapi.db.query('admin::user').findOne({ where: { email: ADMIN.email } });
  await strapi.db.query('admin::user').update({ where: { id }, data: { isActive: false } });
  await strapi
    .plugin('shield')
    .service('runtime')
    .get()
    .state.update(String(id), { epoch: 1, containedAt: Date.now() });
});
afterEach(() => stop());

test('restores the account through a link in the server log, once', async () => {
  const events = [];
  await restart(
    { SHIELD_RELEASE: ADMIN.email },
    { alerts: { notify: (event) => events.push(event) } }
  );
  expect((await signIn(ADMIN.password)).status).toBe(400);
  const code = linkCode();
  expect(code).toMatch(/^\w{40}$/);
  expect(JSON.stringify([events, shieldEvents()])).not.toContain(code);

  const owner = agent();
  // The account is being guessed again while the owner restores it.
  for (let i = 0; i < 10; i += 1) await signIn(`Wrong${i}x`);
  expect((await reset(code, owner)).status).toBe(200);
  expect((await reset(code)).status).toBe(400);
  expect((await signIn(NEW, owner)).status).toBe(200);
  expect((await signIn(NEW)).status).toBe(400);

  // The variable is still set at the next restart.
  await restart({ SHIELD_RELEASE: ADMIN.email });
  expect(linkCode()).toBe(0);
  expect((await signIn(NEW, owner)).status).toBe(200);

  await restart({ SHIELD_RELEASE: `${ADMIN.email}#2` });
  expect(linkCode()).toMatch(/^\w{40}$/);
  expect((await signIn(NEW, owner)).status).toBe(400);

  await restart();
  await restart({ SHIELD_RELEASE: `${ADMIN.email}#2` });
  expect(linkCode()).toMatch(/^\w{40}$/);
});

test('the link stops working after an hour, also across a restart', async () => {
  await restart({ SHIELD_RELEASE: ADMIN.email });
  const code = linkCode();
  advance(61 * MINUTE);
  expect((await reset(code)).status).toBe(400);

  await strapi.db.query('admin::user').updateMany({
    where: { email: ADMIN.email },
    data: { resetPasswordToken: code, resetPasswordTokenExpiresAt: new Date(Date.now() + 1e9) },
  });
  await stop({ keepDb: true });
  await start({ keepDb: true, env: { SHIELD_RELEASE: ADMIN.email } });
  advance(61 * MINUTE);
  await stop({ keepDb: true });
  const real = Date.now;
  jest.spyOn(Date, 'now').mockImplementation(() => real() + 62 * MINUTE);
  strapi = await start({ keepDb: true, env: { SHIELD_RELEASE: ADMIN.email } });
  const user = await strapi.db.query('admin::user').findOne({ where: { email: ADMIN.email } });
  expect(user.resetPasswordToken).toBeNull();
});

test('mail that cannot be sent does not stop startup, and an unknown email is reported', async () => {
  await restart({ SHIELD_RELEASE: ADMIN.email });
  expect(linkCode()).toMatch(/^\w{40}$/);
  await restart({ SHIELD_RELEASE: 'nobody@example.com' });
  expect(linkCode()).toBe(0);
  expect(
    logs().filter(({ level, text }) => level === 'warn' && text.includes('SHIELD_RELEASE'))
  ).toHaveLength(1);
});
