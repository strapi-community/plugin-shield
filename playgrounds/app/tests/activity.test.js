'use strict';

const {
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  login,
  shieldEvents,
} = require('./helpers/strapi');

let strapi;
let token;
let role;
let address = 0;
const events = (rule) => shieldEvents().filter((event) => event.rule === rule);
const from = (request) =>
  request.set('x-forwarded-for', `203.0.${(address += 1) >> 8}.${address % 256}`);
const get = (url) => from(agent().get(url));
const admin = (method, url, body) => {
  const request = agent()[method](url).set('authorization', `Bearer ${token}`);
  return body ? request.send(body) : request;
};
const times = async (count, run) => {
  for (let i = 0; i < count; i += 20) {
    await Promise.all(Array.from({ length: Math.min(20, count - i) }, (_v, j) => run(i + j)));
  }
};

beforeEach(async () => {
  strapi = await start({ shield: { rules: { signupBurst: { alert: true } } } });
  await createFirstAdmin();
  token = await login();
  role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  for (const action of ['api::article.article.find', 'plugin::users-permissions.user.find']) {
    await strapi.db
      .query('plugin::users-permissions.permission')
      .create({ data: { action, role: role.id } });
  }
});
afterEach(() => stop());

test('patternedReads: testing one field over and over is reported, whatever the address', async () => {
  await times(49, (i) => get(`/api/articles?filters[title][$startsWith]=s3cret${i}`));
  expect(events('patternedReads')).toEqual([]);
  await get('/api/articles?filters[title][$startsWith]=s3cretZ');
  expect(events('patternedReads')[0]).toMatchObject({
    outcome: 'none',
    field: 'title',
    route: 'GET /api/articles',
  });
  expect(JSON.stringify(shieldEvents())).not.toContain('s3cret');
});

test('patternedReads: covers HEAD requests', async () => {
  await times(25, (i) => get(`/api/articles?filters[title][$notContains]=v${i}`));
  await times(25, (i) => from(agent().head(`/api/articles?filters[title][$notContains]=w${i}`)));
  expect(events('patternedReads')).toHaveLength(1);
});

test('patternedReads: covers GraphQL', async () => {
  await times(50, (i) =>
    from(agent().post('/graphql')).send({
      query: `{ articles(filters: { title: { startsWith: "v${i}" } }) { title } }`,
    })
  );
  expect(events('patternedReads')).toHaveLength(1);
});

test('patternedReads: ordinary sites stay quiet', async () => {
  const before = shieldEvents().length;
  await times(60, (i) => get(`/api/articles?filters[slug][$eq]=page-${i}`));
  await times(60, (i) =>
    get(`/api/articles?filters[publishedAt][$lte]=${new Date(1.7e12 + i * 1000).toISOString()}`)
  );
  await times(60, (i) => get(`/api/articles?filters[id][$gt]=${i}`));
  await times(60, () => get('/api/articles?filters[title][$contains]=same'));
  expect(shieldEvents()).toHaveLength(before);
});

test('bulkRead: site users read in bulk are reported, public content is not', async () => {
  await strapi.db.query('plugin::users-permissions.user').createMany({
    data: Array.from({ length: 250 }, (_v, i) => ({
      username: `u${i}`,
      email: `u${i}@example.com`,
      provider: 'local',
    })),
  });
  const list = () => agent().get('/api/users').set('x-forwarded-for', '198.51.100.9');
  await times(4, list);
  expect(events('bulkRead')).toEqual([]);
  await list();
  expect(events('bulkRead')[0]).toMatchObject({
    outcome: 'none',
    route: 'GET /api/users',
    address: '198.51.100.9',
  });

  const before = shieldEvents().length;
  await times(60, (i) => agent().get(`/api/articles?pagination[page]=${i + 1}`));
  expect(shieldEvents()).toHaveLength(before);
});

test('bulkRead: paging through a whole type in the admin panel is reported', async () => {
  const page = (n) =>
    admin('get', `/content-manager/collection-types/api::article.article?page=${n}&pageSize=100`);
  await times(40, (i) => page((i % 2) + 1));
  expect(events('bulkRead')).toEqual([]);
  await times(20, (i) => page(i + 1));
  expect(events('bulkRead')[0]).toMatchObject({ account: { kind: 'admin', email: ADMIN.email } });
});

test('bulkRead: a panel that loads many short lists at once is not a copy of the data', async () => {
  const url = '/content-manager/collection-types/api::article.article?page=1&pageSize=100';
  await Promise.all(Array.from({ length: 30 }, () => admin('get', url)));
  expect(events('bulkRead')).toEqual([]);
});

test('bulkRead: users read through GraphQL count too', async () => {
  await strapi.db.query('plugin::users-permissions.user').createMany({
    data: Array.from({ length: 100 }, (_v, i) => ({
      username: `u${i}`,
      email: `u${i}@example.com`,
      provider: 'local',
    })),
  });
  const read = (field) =>
    agent().post('/graphql').set('x-forwarded-for', '198.51.100.9').send({ query: field });
  await times(6, () =>
    read('{ usersPermissionsUsers(pagination: { pageSize: 100 }) { username } }')
  );
  await times(5, () =>
    read(
      '{ usersPermissionsUsers_connection(pagination: { pageSize: 100 }) { nodes { username } } }'
    )
  );
  expect(events('bulkRead')).not.toEqual([]);
});

test('newAdmin: creating admins and changing roles is reported, whichever way it happens', async () => {
  const start = events('newAdmin').length;
  const editor = await strapi.db.query('admin::role').findOne({ where: { code: 'strapi-editor' } });
  const superAdmin = await strapi.db
    .query('admin::role')
    .findOne({ where: { code: 'strapi-super-admin' } });
  const created = await admin('post', '/admin/users', {
    firstname: 'Bo',
    email: 'bo@example.com',
    roles: [editor.id],
  });
  expect(created.status).toBe(201);
  expect(events('newAdmin')).toHaveLength(start + 1);
  await admin('put', `/admin/users/${created.body.data.id}`, { roles: [superAdmin.id] });
  expect(events('newAdmin')).toHaveLength(start + 2);
  await admin('put', `/admin/users/${created.body.data.id}`, { firstname: 'Bob' });
  expect(events('newAdmin')).toHaveLength(start + 2);
  const changed = await admin('put', `/admin/roles/${editor.id}/permissions`, { permissions: [] });
  expect(changed.status).toBe(200);
  expect(events('newAdmin')).toHaveLength(start + 3);
});

test('newCredential: tokens and webhooks are reported, using a token is not', async () => {
  const created = await admin('post', '/admin/api-tokens', {
    name: 'n',
    description: '',
    type: 'full-access',
    lifespan: null,
  });
  expect(created.status).toBe(201);
  expect(events('newCredential')).toHaveLength(1);
  const { accessKey } = created.body.data;
  await agent().get('/api/articles').set('authorization', `Bearer ${accessKey}`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(events('newCredential')).toHaveLength(1);
  expect(
    (
      await admin('post', '/admin/transfer/tokens', {
        name: 't',
        description: '',
        lifespan: null,
        permissions: ['pull'],
      })
    ).status
  ).toBe(201);
  expect(
    (
      await admin('post', '/admin/webhooks', {
        name: 'w',
        url: 'https://example.com/x',
        headers: {},
        events: ['entry.create'],
      })
    ).status
  ).toBe(201);
  expect(events('newCredential')).toHaveLength(3);
  expect(JSON.stringify(shieldEvents())).not.toContain(accessKey);
  expect(JSON.stringify(shieldEvents())).not.toContain('example.com/x');
});

test('dataTransfer: opening a transfer is reported', async () => {
  await agent().get('/admin/transfer/runner/pull').set('authorization', 'Bearer x');
  expect(events('dataTransfer')[0]).toMatchObject({
    level: 'warning',
    route: 'GET /admin/transfer/runner/pull',
  });
});

test('bursts of uploads and sign-ups are reported', async () => {
  await times(50, () =>
    agent()
      .post('/api/upload')
      .set('x-forwarded-for', '198.51.100.9')
      .attach('files', Buffer.from('x'), 'a.txt')
  );
  expect(events('uploadBurst')[0]).toMatchObject({ address: '198.51.100.9' });
  const statuses = [];
  await times(20, async (i) => {
    const res = await from(agent().post('/api/auth/local/register')).send({
      username: `user${i}`,
      email: `n${i}@example.com`,
      password: 'Password123',
    });
    statuses.push(`${res.status} ${res.body.error?.message}`);
  });
  expect([...new Set(statuses)]).toEqual(['200 undefined']);
  expect(events('signupBurst')).not.toEqual([]);
});

test('starting up reports nothing', async () => {
  const seen = shieldEvents().filter(({ route }) => !route);
  expect(seen).toEqual([]);
  await stop({ keepDb: true });
  await start({ keepDb: true });
  expect(shieldEvents()).toEqual([]);
});
