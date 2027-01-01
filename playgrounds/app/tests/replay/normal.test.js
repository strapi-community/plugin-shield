'use strict';

// What must never be refused. Alerts are allowed to be wrong now and then, blocking is not.

const { ADMIN, start, stop, agent, createFirstAdmin, shieldEvents } = require('../helpers/strapi');

let strapi;
let admin;
const inBatches = async (count, run) => {
  const statuses = {};
  for (let i = 0; i < count; i += 25) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(25, count - i) }, (_v, j) => run(i + j))
    );
    for (const { status } of batch) statuses[status] = (statuses[status] ?? 0) + 1;
  }
  return statuses;
};
const alerted = () => [...new Set(shieldEvents().map(({ rule, level }) => `${rule} (${level})`))];

beforeAll(async () => {
  strapi = await start({
    shield: { rules: { newLocation: { alert: true }, signupBurst: { alert: true } } },
  });
  await createFirstAdmin();
  const client = agent();
  const res = await client
    .post('/admin/login')
    .send({ email: ADMIN.email, password: ADMIN.password });
  const token = res.body.data.accessToken ?? res.body.data.token;
  admin = (method, url, body) =>
    client[method](url).set('authorization', `Bearer ${token}`).send(body);
  for (let i = 0; i < 60; i += 1) {
    await strapi
      .documents('api::article.article')
      .create({ data: { title: `Article ${i}`, slug: `a-${i}` }, status: 'published' });
  }
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  await strapi.db
    .query('plugin::users-permissions.permission')
    .create({ data: { action: 'api::article.article.find', role: role.id } });
});
afterAll(() => stop());

let seen = 0;
beforeEach(() => {
  seen = shieldEvents().length;
});
const newEvents = () => shieldEvents().slice(seen);

test('a static site build', async () => {
  const pages = await inBatches(200, (i) =>
    agent().get(`/api/articles?pagination[page]=${(i % 6) + 1}&populate=*&sort=title:asc`)
  );
  const slugs = await inBatches(300, (i) =>
    agent().get(`/api/articles?filters[slug][$eq]=a-${i}&fields[0]=title`)
  );
  expect([pages, slugs]).toEqual([{ 200: 200 }, { 200: 300 }]);
  expect(newEvents()).toEqual([]);
});

test('a server-rendered front end with an API token at 50 times its usual rate', async () => {
  const { body } = await admin('post', '/admin/api-tokens', {
    name: 'site',
    description: '',
    type: 'read-only',
    lifespan: null,
  });
  seen = shieldEvents().length;
  const now = () => new Date().toISOString();
  const statuses = await inBatches(1_500, () =>
    agent()
      .get(`/api/articles?filters[publishedAt][$lte]=${now()}&pagination[limit]=10`)
      .set('authorization', `Bearer ${body.data.accessKey}`)
  );
  expect(statuses).toEqual({ 200: 1_500 });
  expect(newEvents()).toEqual([]);
});

test('a busy search box may be reported, and keeps working', async () => {
  const statuses = await inBatches(200, (i) =>
    agent().get(`/api/articles?filters[title][$containsi]=word${i}`)
  );
  expect(statuses).toEqual({ 200: 200 });
  expect(
    newEvents().every(({ rule, outcome }) => rule === 'patternedReads' && outcome === 'none')
  ).toBe(true);
});

test('an office behind one address, with people who mistype', async () => {
  const users = await Promise.all(
    Array.from({ length: 30 }, (_v, i) =>
      strapi
        .plugin('users-permissions')
        .service('user')
        .add({
          username: `user${i}`,
          email: `user${i}@example.com`,
          password: 'Office1234',
          confirmed: true,
          provider: 'local',
          role: 1,
        })
    )
  );
  const attempt = (i, password) =>
    agent()
      .post('/api/auth/local')
      .set('x-forwarded-for', '203.0.113.50')
      .send({ identifier: users[i].email, password });
  await inBatches(30, (i) => attempt(i, 'mistyped'));
  expect(await inBatches(30, (i) => attempt(i, 'Office1234'))).toEqual({ 200: 30 });
  expect(newEvents().every(({ outcome }) => outcome === 'none')).toBe(true);
});

test('an editor at work', async () => {
  const type = '/content-manager/collection-types/api::article.article';
  const statuses = {};
  const count = ({ status }) => {
    statuses[status] = (statuses[status] ?? 0) + 1;
  };
  for (let i = 0; i < 40; i += 1) {
    count(await admin('get', `${type}?page=${(i % 6) + 1}&pageSize=10&_sort=title:ASC`));
    const created = await admin('post', type, { title: `Draft ${i}` });
    count(created);
    count(
      await admin('put', `${type}/${created.body.data.documentId}`, { title: `Draft ${i} again` })
    );
  }
  count(await admin('get', '/admin/users?page=1&pageSize=10'));
  expect(Object.keys(statuses).filter((status) => !status.startsWith('2'))).toEqual([]);
  expect(newEvents()).toEqual([]);
});

test('an ordinary read costs no extra database query', async () => {
  const { state } = strapi.plugin('shield').service('runtime').get();
  state.stop();
  const queries = [];
  const listener = ({ sql }) => queries.push(sql);
  strapi.db.connection.on('query', listener);
  await agent().get('/api/articles');
  await agent().get('/api/articles?filters[title][$startsWith]=A&populate=*');
  strapi.db.connection.removeListener('query', listener);
  expect(queries.length).toBeGreaterThan(0);
  expect(queries.filter((sql) => sql.includes('shield') || sql.includes('admin_users'))).toEqual(
    []
  );
  process.stdout.write(`Rules that fired on normal traffic: ${alerted().join(', ')}\n`);
});
