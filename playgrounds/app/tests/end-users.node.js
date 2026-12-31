'use strict';

// Runs in a project that has the End Users plugin, and is skipped in others. On Node's own test
// runner, as jest cannot load that plugin: pnpm --filter playground-app run test:end-users

const { afterEach, test } = require('node:test');
const { expect } = require('expect');

const { start, stop, agent, shieldEvents } = require('./helpers/strapi');

const isInstalled = () => {
  try {
    return Boolean(require.resolve('@strapi/plugin-end-users/package.json'));
  } catch {
    return false;
  }
};
const it = isInstalled() ? test : test.skip;

let strapi;
let mails;
let address = 0;
const from = (request) => request.set('x-forwarded-for', `203.0.113.${(address += 1) % 256}`);
const boot = async (options = {}) => {
  strapi = await start(options);
  mails = [];
  strapi.plugin('email').provider.send = async (mail) => void mails.push(mail);
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const events = (rule) => shieldEvents().filter((event) => event.rule === rule);
const post = (path, body) => from(agent().post(`/api/auth${path}`)).send(body);
const signUp = (name) =>
  post('/sign-up/email', { email: `${name}@example.com`, name, password: 'Visitor1234' });
afterEach(() => stop());

it('failed logins are reported, per account and per address', async () => {
  await boot();
  expect((await signUp('ana')).status).toBe(200);
  for (let i = 0; i < 10; i += 1)
    expect(
      (await post('/sign-in/email', { email: 'Ana@example.com', password: `wrong${i}xx` })).status
    ).toBeGreaterThanOrEqual(400);
  expect(events('siteLoginGuessing')).toEqual([
    expect.objectContaining({
      account: { kind: 'site', email: 'ana@example.com' },
      route: 'POST /api/auth/sign-in/email',
      outcome: 'none',
    }),
  ]);
  for (let i = 0; i < 10; i += 1)
    await agent()
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', '203.0.114.1')
      .send({ email: `someone${i}@example.com`, password: 'wrong1234' });
  expect(events('siteLoginGuessing')).toHaveLength(2);
});

it('a flood of password resets sends a few mails, and answers the same', async () => {
  await boot();
  await signUp('ana');
  await settle();
  mails = [];
  const answers = [];
  for (let i = 0; i < 9; i += 1) {
    const res = await post('/request-password-reset', {
      email: 'ana@example.com',
      redirectTo: 'http://localhost:1337/reset',
    });
    answers.push(`${res.status} ${res.text}`);
  }
  await settle();
  expect(answers[0]).toMatch(/^200/);
  expect(new Set(answers).size).toBe(1);
  expect(mails).toHaveLength(5);
  expect(mails.every(({ to }) => to === 'ana@example.com')).toBe(true);
  expect(events('resetAbuse').length).toBeGreaterThan(0);
});

it('the token in the address of a reset link never gets into an alert', async () => {
  await boot();
  await from(
    agent().get(
      '/api/auth/reset-password/s3cretToken?filters[createdBy][resetPasswordToken][$gt]=a'
    )
  );
  expect(events('secretProbing')).toHaveLength(1);
  expect(JSON.stringify(shieldEvents())).not.toMatch(/s3crettoken/i);
});

it('sign-ups and long lists of users are reported', async () => {
  const shield = {
    rules: { signupBurst: { alert: true, threshold: 3 }, bulkRead: { records: 3 } },
  };
  await boot({ shield });
  for (const name of ['ana', 'bo', 'cy', 'di']) expect((await signUp(name)).status).toBe(200);
  expect(events('signupBurst')).toHaveLength(2);

  const role = await strapi.db
    .query('plugin::end-users.role')
    .findOne({ where: { type: 'public' } });
  await strapi.db.query('plugin::end-users.permission').create({
    data: {
      action: 'plugin::end-users.user.find',
      properties: {},
      conditions: [],
      role: role.id,
    },
  });
  const list = await agent().get('/api/users');
  expect([list.status, list.body.data?.length]).toEqual([200, 4]);
  expect(events('bulkRead')).toHaveLength(1);
  const graphql = await agent().post('/graphql').send({ query: '{ endUsers { email } }' });
  expect(graphql.body.data?.endUsers).toHaveLength(4);
  expect(events('bulkRead')).toHaveLength(2);
});

it('in lockdown people can log in and out, and cannot sign up or ask for mail', async () => {
  await boot();
  await signUp('ana');
  await stop({ keepDb: true });
  await boot({ keepDb: true, env: { SHIELD_LOCKDOWN: 'true' } });
  const login = await post('/sign-in/email', { email: 'ana@example.com', password: 'Visitor1234' });
  expect(login.status).toBe(200);
  const client = agent();
  await client
    .post('/api/auth/sign-in/email')
    .send({ email: 'ana@example.com', password: 'Visitor1234' });
  expect((await client.get('/api/auth/get-session')).body?.user?.email).toBe('ana@example.com');
  const origin = 'http://localhost:1337';
  expect((await client.post('/api/auth/sign-out').set('origin', origin).send({})).status).toBe(200);
  expect((await signUp('bo')).status).toBe(403);
  expect((await post('/request-password-reset', { email: 'ana@example.com' })).status).toBe(403);
});

it('with the old addresses of Users & Permissions kept on, those are covered too', async () => {
  await boot({ endUsers: { compat: { usersPermissions: true } } });
  await signUp('ana');
  for (let i = 0; i < 10; i += 1)
    await post('/local', { identifier: 'ana@example.com', password: `wrong${i}xx` });
  expect(events('siteLoginGuessing')).toHaveLength(1);
});
