'use strict';

// Runs on versions of Strapi that have two-factor login for admins, and is skipped on others.

const { createHmac } = require('crypto');
const fs = require('fs');
const path = require('path');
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
const features = { future: { unstableAdminMfa: true } };
const COOKIE = 'strapi_admin_browser=';
const services = path.join(
  path.dirname(
    require.resolve('@strapi/admin/package.json', { paths: [require.resolve('@strapi/strapi')] })
  ),
  'dist/server/server/src/services'
);
const it = fs.existsSync(path.join(services, 'mfa.js')) ? test : test.skip;

let strapi;
let codes;

const totp = (secret) => {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/=+$/, '')]
    .map((letter) => letters.indexOf(letter).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const number = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, '0');
};
const mfa = () => strapi.service('admin::mfa');
const userId = async () =>
  String((await strapi.db.query('admin::user').findOne({ where: { email: ADMIN.email } })).id);
const boot = async (options = {}) => {
  strapi = await start({ features, ...options });
};
const enrol = async () => {
  await createFirstAdmin();
  const id = await userId();
  const { secret } = await mfa().beginEnrolment(id);
  ({ recoveryCodes: codes } = await mfa().confirmEnrolment(id, totp(secret), {}));
};
const cookiesOf = (res) => (res.headers['set-cookie'] ?? []).join();
const password = (client, value = ADMIN.password) =>
  client.post('/admin/login').send({ email: ADMIN.email, password: value });
const secondFactor = (client, { body }) =>
  client
    .post('/admin/login/mfa')
    .send({ challengeToken: body.data.challengeToken, code: codes.pop() });
const guess = async () => {
  for (let i = 0; i < 10; i += 1) await password(agent(), `Wrong${i}x`);
};
const createToken = (client, { body }) =>
  client
    .post('/admin/api-tokens')
    .set('authorization', `Bearer ${body.data.accessToken}`)
    .send({ name: `t${Date.now()}`, description: '', type: 'read-only', lifespan: null });
const takeovers = () => shieldEvents().filter(({ rule }) => rule === 'accountTakeover');
afterEach(() => stop());

it('the password alone does not make a browser known, both factors do', async () => {
  await boot();
  await enrol();
  const client = agent();
  const first = await password(client);
  expect([first.status, first.body.data.mfaRequired]).toEqual([200, true]);
  expect(cookiesOf(first)).not.toContain(COOKIE);
  const second = await secondFactor(client, first);
  expect(second.status).toBe(200);
  expect(cookiesOf(second)).toContain(COOKIE);
  const places = () => shieldEvents().filter(({ rule }) => rule === 'newLocation');
  expect(places()).toHaveLength(1);
  await secondFactor(client, await password(client));
  expect(places()).toHaveLength(1);
});

it('after an attack, the second factor proves who it is, and the password alone is no login', async () => {
  await boot();
  await enrol();
  await guess();
  advance(11 * MINUTE);
  const client = agent();
  const first = await password(client);
  expect(first.body.data.mfaRequired).toBe(true);
  expect(takeovers()).toEqual([]);
  const second = await secondFactor(client, first);
  expect(cookiesOf(second)).toContain(COOKIE);
  expect((await createToken(client, second)).status).toBe(201);
  expect(takeovers()).toEqual([]);
});

it('a password reset that waits for the second factor still forgets the other browsers', async () => {
  await boot();
  await enrol();
  const old = agent();
  await secondFactor(old, await password(old));
  const { createToken: create } = strapi.service('admin::token');
  const resetPasswordToken = create();
  await strapi.db.query('admin::user').update({
    where: { email: ADMIN.email },
    data: { resetPasswordToken, resetPasswordTokenExpiresAt: new Date(Date.now() + MINUTE) },
  });
  const client = agent();
  const { epoch } = strapi
    .plugin('shield')
    .service('runtime')
    .get()
    .state.get(await userId());
  const reset = await client
    .post('/admin/reset-password')
    .send({ resetPasswordToken, password: 'Changed123' });
  expect(reset.body.data.mfaRequired).toBe(true);
  expect((await secondFactor(client, reset)).status).toBe(200);
  const { state } = strapi.plugin('shield').service('runtime').get();
  expect(state.get(await userId()).epoch).toBe(epoch + 1);
});

it('a listed admin gets through a lockdown with both factors', async () => {
  await boot();
  await enrol();
  await stop({ keepDb: true });
  await boot({
    keepDb: true,
    env: { SHIELD_LOCKDOWN: 'true', SHIELD_LOCKDOWN_ADMINS: ADMIN.email },
  });
  await nextSecond();
  const client = agent();
  const second = await secondFactor(client, await password(client));
  expect(second.status).toBe(200);
  const me = await client
    .get('/admin/users/me')
    .set('authorization', `Bearer ${second.body.data.accessToken}`);
  expect(me.status).toBe(200);
});
