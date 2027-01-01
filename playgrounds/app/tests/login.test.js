'use strict';

const {
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  advance,
  shieldEvents,
} = require('./helpers/strapi');

const MINUTE = 60_000;
let strapi;
let mails;
let known; // A browser this admin has logged in from.
let address = 0;

const boot = async (shield = {}) => {
  strapi = await start({ shield });
  mails = [];
  strapi.plugin('email').provider.send = async (mail) => void mails.push(mail);
  known = agent();
  await createFirstAdmin();
  await known.post('/admin/login').send(credentials());
};
const credentials = (extra) => ({ email: ADMIN.email, password: ADMIN.password, ...extra });
/** A request from an address never seen before, as a forged header makes it look. */
const from = (request) =>
  request.set('x-forwarded-for', `203.0.${(address += 1) >> 8}.${address % 256}`);
const attempt = (extra, { client = agent(), url = '/admin/login' } = {}) =>
  from(client.post(url)).send(credentials(extra));
const guess = async (times, options) => {
  for (let i = 0; i < times; i += 1) await attempt({ password: `Wrong${i}pass` }, options);
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Strapi answers before its mail is sent: wait for the mails, then for any that should not come. */
const settle = async (expected) => {
  for (let i = 0; i < 100 && mails.length < expected; i += 1) await wait(50);
  await wait(200);
};
const events = (rule) => shieldEvents().filter((event) => event.rule === rule);

describe('protecting', () => {
  beforeEach(() => boot());
  afterEach(() => stop());

  test('while an admin is being guessed, a new browser is refused and a known one is not', async () => {
    const wrong = await attempt({ password: 'Wrong1pass' });
    await guess(9);
    const right = await attempt();
    expect(right.status).toBe(wrong.status);
    expect(right.body).toEqual(wrong.body);
    expect(events('passwordGuessing')[0]).toMatchObject({
      outcome: 'blocked',
      account: { kind: 'admin', email: ADMIN.email },
      route: 'POST /admin/login',
    });
    expect((await attempt({}, { client: known })).status).toBe(200);
    expect(JSON.stringify(shieldEvents())).not.toMatch(/Wrong\dpass|Password123/);

    advance(9 * MINUTE);
    expect((await attempt()).status).toBe(400);
    advance(9 * MINUTE);
    expect((await attempt()).status).toBe(400); // The try at minute 9 started the wait again.
    advance(11 * MINUTE);
    expect((await attempt()).status).toBe(200);
  });

  test('other spellings of the login address count too', async () => {
    await guess(5, { url: '/ADMIN/login' });
    await guess(5, { url: '/admin/login/' });
    expect((await attempt()).status).toBe(400);
  });

  test('a password in the address of the request is refused too', async () => {
    await guess(10);
    const query = `?email=${encodeURIComponent(ADMIN.email)}&password=${ADMIN.password}`;
    for (const body of [{}, { email: ADMIN.email }, { password: ADMIN.password }]) {
      expect((await from(agent().post(`/admin/login${query}`)).send(body)).status).not.toBe(200);
    }
    expect((await from(agent().post(`/admin/login${query}`))).status).not.toBe(200);
  });

  test('a login with the email in the address counts like any other', async () => {
    for (let i = 0; i < 10; i += 1) {
      await from(agent().post(`/admin/login?email=${encodeURIComponent(ADMIN.email)}`)).send({
        password: `Wrong${i}pass`,
      });
    }
    expect((await attempt()).status).toBe(400);
  });

  test('guesses sent at the same moment get no more tries than guesses in a row', async () => {
    const wrong = Array.from({ length: 30 }, (_v, i) => attempt({ password: `Wrong${i}pass` }));
    const [right] = await Promise.all([Promise.all(wrong).then(() => attempt()), ...wrong]);
    expect(right.status).toBe(400);

    advance(11 * MINUTE);
    // Nothing has failed yet when the last of these arrives, so only counting them as they come in helps.
    const together = await Promise.all(
      [...Array(25).keys()].map((i) =>
        attempt({ password: i < 24 ? `Wrong${i}pass` : ADMIN.password })
      )
    );
    expect(together.at(-1).status).toBe(400);
  });

  test('mistakes in a known browser never start a block', async () => {
    await guess(15, { client: known });
    expect((await attempt()).status).toBe(200);
    expect(events('passwordGuessing')).toEqual([]);
  });

  test('an email without an account gets the answer it always gets', async () => {
    const first = await attempt({ email: 'nobody@example.com' });
    for (let i = 0; i < 12; i += 1) await attempt({ email: 'nobody@example.com' });
    const last = await attempt({ email: 'nobody@example.com' });
    expect([last.status, last.body]).toEqual([first.status, first.body]);
    expect((await attempt({ email: { $ne: 'x' }, password: ['x'] })).status).toBe(400);
  });

  test('one address failing on many accounts is reported and not refused', async () => {
    for (let i = 0; i < 10; i += 1) {
      await agent()
        .post('/admin/login')
        .set('x-forwarded-for', '198.51.100.7')
        .send(credentials({ email: `u${i}@example.com` }));
    }
    expect(events('siteLoginGuessing')[0]).toMatchObject({
      outcome: 'none',
      address: '198.51.100.7',
    });
    expect(
      (
        await agent()
          .post('/admin/login')
          .set('x-forwarded-for', '198.51.100.7')
          .send(credentials())
      ).status
    ).toBe(200);
  });

  test('site users: guessing is reported over REST and GraphQL, and never refused', async () => {
    const user = { username: 'sam', email: 'sam@example.com', password: 'Sam12345' };
    await strapi
      .plugin('users-permissions')
      .service('user')
      .add({ ...user, confirmed: true, provider: 'local', role: 1 });
    const rest = (password) =>
      from(agent().post('/api/auth/local')).send({ identifier: 'sam@example.com', password });
    const query = 'mutation($i: UsersPermissionsLoginInput!) { login(input: $i) { jwt } }';
    const graphql = (password) =>
      from(agent().post('/graphql')).send({
        query,
        variables: { i: { identifier: 'Sam@example.com', password } },
      });
    for (let i = 0; i < 5; i += 1) await rest('wrong');
    expect(events('siteLoginGuessing')).toEqual([]);
    for (let i = 0; i < 5; i += 1) await graphql('wrong');
    expect(events('siteLoginGuessing')[0]).toMatchObject({
      outcome: 'none',
      account: { kind: 'site', email: 'sam@example.com' },
    });
    expect((await rest(user.password)).status).toBe(200);
    expect((await graphql(user.password)).body.data.login.jwt).toBeDefined();
  });

  test('many logins in one GraphQL request count one by one', async () => {
    const fields = Array.from(
      { length: 10 },
      (_v, i) => `a${i}: login(input: { identifier: "sam", password: "p${i}" }) { jwt }`
    );
    await agent()
      .post('/graphql')
      .send({ query: `mutation { ${fields.join(' ')} }` });
    expect(events('siteLoginGuessing')).not.toEqual([]);
  });

  test('a flood of reset requests stops sending mail, without saying so', async () => {
    const ask = (client = agent()) =>
      from(client.post('/admin/forgot-password')).send({ email: ADMIN.email });
    const answers = [];
    for (let i = 0; i < 7; i += 1) answers.push(await ask());
    expect(new Set(answers.map(({ status, text }) => `${status} ${text}`)).size).toBe(1);
    await settle(5);
    expect(mails).toHaveLength(5);
    expect(events('resetAbuse')[0]).toMatchObject({
      outcome: 'blocked',
      account: { kind: 'admin', email: ADMIN.email },
    });
    await ask(known);
    await settle(6);
    expect(mails).toHaveLength(6);

    // The owner may be on a new device: they still get one mail every 10 minutes.
    advance(11 * MINUTE);
    await ask();
    await ask();
    await settle(7);
    expect(mails).toHaveLength(7);
  });

  test('site users: a flood of resets is limited over REST and GraphQL', async () => {
    await strapi.plugin('users-permissions').service('user').add({
      username: 'sam',
      email: 'sam@example.com',
      password: 'Sam12345',
      confirmed: true,
      provider: 'local',
      role: 1,
    });
    const gql = () =>
      from(agent().post('/graphql')).send({
        query: 'mutation { forgotPassword(email: "sam@example.com") { ok } }',
      });
    for (let i = 0; i < 5; i += 1) await gql();
    await settle(5);
    const sent = mails.length;
    expect(sent).toBe(5);
    expect((await gql()).status).toBe(429);
    expect(
      (await from(agent().post('/api/auth/forgot-password')).send({ email: 'sam@example.com' }))
        .body
    ).toEqual({ ok: true });
    await settle(sent);
    expect(mails).toHaveLength(sent);
  });

  test('a request that sends no mail does not use up the one that is due', async () => {
    const ask = (extra = {}) =>
      from(agent().post('/admin/forgot-password')).send({ email: ADMIN.email, ...extra });
    for (let i = 0; i < 6; i += 1) await ask();
    await settle(5);
    advance(11 * MINUTE);
    expect((await ask({ nonsense: true })).status).toBe(400);
    await ask();
    await settle(6);
    expect(mails).toHaveLength(6);
  });

  test('one GraphQL request cannot send many mails to one address, or use up the one that is due', async () => {
    await strapi.plugin('users-permissions').service('user').add({
      username: 'sam',
      email: 'sam@example.com',
      password: 'Sam12345',
      confirmed: true,
      provider: 'local',
      role: 1,
    });
    const gql = (fields) =>
      from(agent().post('/graphql')).send({ query: `mutation { ${fields} }` });
    const ask = (name, extra = '') =>
      `${name}: forgotPassword(email: "sam@example.com") ${extra} { ok }`;
    const many = Array.from({ length: 20 }, (_v, i) => ask(`a${i}`)).join(' ');
    expect((await gql(many)).status).toBe(429);
    await gql(
      `${ask('a', '@skip(if: true)')} b: login(input: { identifier: "x", password: "y" }) { jwt }`
    );
    expect((await gql(ask('a'))).body.data.a).toEqual({ ok: true });
    await settle(1);
    expect(mails).toHaveLength(1);
  });

  test('an unrelated error in the same request does not hand the reset mail back', async () => {
    await strapi.plugin('users-permissions').service('user').add({
      username: 'sam',
      email: 'sam@example.com',
      password: 'Sam12345',
      confirmed: true,
      provider: 'local',
      role: 1,
    });
    const query =
      'mutation { a: forgotPassword(email: "sam@example.com") { x: ok } b: login(input: { identifier: "x", password: "y" }) { jwt } }';
    const statuses = [];
    for (let i = 0; i < 9; i += 1)
      statuses.push((await from(agent().post('/graphql')).send({ query })).status);
    await settle(5);
    expect(mails).toHaveLength(5);
    expect(statuses.slice(5)).toEqual([429, 429, 429, 429]);
  });

  test('invalid reset tokens are reported', async () => {
    for (let i = 0; i < 5; i += 1) {
      await from(agent().post('/admin/reset-password')).send({
        resetPasswordToken: `s3cret${i}`,
        password: 'Password123',
      });
    }
    expect(events('resetAbuse')[0]).toMatchObject({
      outcome: 'none',
      route: 'POST /admin/reset-password',
    });
    expect(JSON.stringify(shieldEvents())).not.toContain('s3cret');
  });

  test('a login from a new browser after an attack is urgent, and the browser stays unknown', async () => {
    await guess(10);
    advance(11 * MINUTE);
    const client = agent();
    expect((await attempt({}, { client })).status).toBe(200);
    expect(events('accountTakeover')[0]).toMatchObject({ level: 'urgent', outcome: 'none' });
    await guess(10);
    expect((await attempt({}, { client })).status).toBe(400);
  });
});

test('protects an admin panel served from another path', async () => {
  strapi = await start({ admin: { url: '/dashboard' } });
  await createFirstAdmin();
  await guess(10);
  expect((await attempt()).status).toBe(400);
  await stop();
});

describe('not protecting', () => {
  afterEach(() => stop());

  test.each([
    [{ mode: 'observe' }],
    [{ rules: { passwordGuessing: { action: 'none' }, resetAbuse: { action: 'none' } } }],
  ])('with %j it reports and refuses nothing', async (shield) => {
    await boot(shield);
    await guess(10);
    expect(events('passwordGuessing')[0]).toMatchObject({ outcome: 'none' });
    expect((await attempt()).status).toBe(200);
    for (let i = 0; i < 7; i += 1)
      await from(agent().post('/admin/forgot-password')).send({ email: ADMIN.email });
    await settle(7);
    expect(mails).toHaveLength(7);
  });
});
