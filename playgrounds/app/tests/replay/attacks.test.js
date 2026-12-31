'use strict';

// Common attacks, with invented data. Each test plays one through and checks
// what was stopped and what the owner heard about it.

const { ADMIN, start, stop, agent, createFirstAdmin, advance } = require('../helpers/strapi');

const MINUTE = 60_000;
let strapi;
let alerts;
let address = 0;
const from = (request) =>
  request.set('x-forwarded-for', `198.18.${(address += 1) >> 8}.${address % 256}`);
const inBatches = async (count, run) => {
  const results = [];
  for (let i = 0; i < count; i += 25) {
    results.push(
      ...(await Promise.all(Array.from({ length: Math.min(25, count - i) }, (_v, j) => run(i + j))))
    );
  }
  return results;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
const signIn = async (client, password = ADMIN.password) => {
  const res = await from(client.post('/admin/login')).send({ email: ADMIN.email, password });
  const token = res.body.data?.accessToken ?? res.body.data?.token;
  return {
    status: res.status,
    get: (url) => from(client.get(url)).set('authorization', `Bearer ${token}`),
    post: (url, body) => from(client.post(url)).set('authorization', `Bearer ${token}`).send(body),
  };
};

beforeEach(async () => {
  alerts = [];
  strapi = await start({ shield: { alerts: { notify: (event) => alerts.push(event) } } });
  await createFirstAdmin();
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  await strapi.db
    .query('plugin::users-permissions.permission')
    .create({ data: { action: 'api::article.article.find', role: role.id } });
});
afterEach(() => stop());

test('reading a reset token one character at a time gives nothing away', async () => {
  await from(agent().post('/admin/forgot-password')).send({ email: ADMIN.email });
  await settle();
  const { resetPasswordToken } = await strapi.db
    .query('admin::user')
    .findOne({ where: { email: ADMIN.email } });
  expect(resetPasswordToken).toMatch(/^\w{40}$/);
  const guesses = await inBatches(300, (i) => {
    // Half of the guesses are right, which must not show.
    const value = i % 2 ? resetPasswordToken.slice(0, (i % 40) + 1) : `${i}zz`;
    return from(
      agent().get(`/api/articles?filters[createdBy][resetPasswordToken][$startsWith]=${value}`)
    );
  });
  expect(new Set(guesses.map(({ status, text }) => `${status} ${text}`)).size).toBe(1);
  expect(guesses[0].status).toBe(400);
  await settle();
  expect(alerts.filter(({ rule }) => rule === 'secretProbing')).toHaveLength(1);
  expect(JSON.stringify(alerts)).not.toContain(resetPasswordToken.slice(0, 8));
});

test('hundreds of guesses, each from another address, do not get in, with the right password among them', async () => {
  const known = agent();
  expect((await signIn(known)).status).toBe(200);
  const results = await inBatches(400, (i) =>
    signIn(agent(), i === 300 ? ADMIN.password : `Guess${i}xx`)
  );
  expect(results.filter(({ status }) => status === 200)).toEqual([]);
  expect((await signIn(known)).status).toBe(200);
  await settle();
  expect(alerts.filter(({ rule }) => rule === 'passwordGuessing')).toHaveLength(1);
});

test('a guessed login that comes back later is cut off before it can copy much or stay', async () => {
  for (let i = 0; i < 300; i += 1)
    await strapi.documents('api::article.article').create({ data: { title: `t${i}` } });
  await inBatches(20, (i) => signIn(agent(), `Guess${i}xx`));
  advance(11 * MINUTE);
  const intruder = await signIn(agent());
  expect(intruder.status).toBe(200);
  let copied = 0;
  for (let page = 1; page <= 3; page += 1) {
    const res = await intruder.get(
      `/content-manager/collection-types/api::article.article?page=${page}&pageSize=100`
    );
    copied += res.body.results?.length ?? 0;
  }
  expect(copied).toBeLessThanOrEqual(200);
  for (const name of ['one', 'two']) {
    const res = await intruder.post('/admin/transfer/tokens', {
      name,
      description: '',
      lifespan: null,
      permissions: ['pull'],
    });
    expect(res.status).not.toBe(201);
  }
  expect(await strapi.db.query('admin::transfer-token').count()).toBe(0);
  await settle();
  expect(alerts.filter(({ level }) => level === 'urgent').map(({ outcome }) => outcome)).toEqual([
    'none',
    'contained',
  ]);
});
