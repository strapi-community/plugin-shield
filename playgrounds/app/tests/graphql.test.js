'use strict';

const { start, stop, agent, shieldEvents } = require('./helpers/strapi');

let strapi;
beforeAll(async () => {
  strapi = await start();
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  for (const action of ['find', 'create']) {
    await strapi.db.query('plugin::users-permissions.permission').create({
      data: { action: `api::article.article.${action}`, role: role.id },
    });
  }
});
afterAll(() => stop());

const gql = (body, url = '/graphql') => agent().post(url).send(body);

test.each(['/graphql', '/graphql?x=1'])('queries and mutations still work on %s', async (url) => {
  const created = await gql(
    {
      query: 'mutation($d: ArticleInput!) { createArticle(data: $d) { title } }',
      variables: { d: { title: 'Hi' } },
    },
    url
  );
  expect(created.body).toEqual({ data: { createArticle: { title: 'Hi' } } });
  const found = await gql(
    { query: '{ articles(filters: { title: { eq: "Hi" } }) { title } }' },
    url
  );
  expect(found.body.data.articles.length).toBeGreaterThan(0);
});

test.each(['/graphql', '/graphql?x=1', '/GraphQL/'])(
  'a probing query on %s never gets an answer',
  async (url) => {
    const before = shieldEvents().length;
    const res = await gql(
      {
        query:
          '{ usersPermissionsUsers(filters: { password: { startsWith: "s3cretValue" } }) { username } }',
      },
      url
    );
    expect(res.body.data?.usersPermissionsUsers).toBeUndefined();
    if (res.status === 404) return; // Strapi does not serve this spelling.
    expect(res.status).toBe(400);
    expect(shieldEvents().slice(before)).toEqual([
      expect.objectContaining({
        rule: 'secretProbing',
        outcome: 'blocked',
        field: 'password',
        route: 'POST /graphql',
      }),
    ]);
    expect(JSON.stringify(shieldEvents())).not.toContain('s3cretValue');
  }
);

test('broken and oversized bodies get an error, not a hang', async () => {
  const broken = await agent()
    .post('/graphql')
    .set('content-type', 'application/json')
    .send('{ broken');
  expect(broken.status).toBe(400);
  const big = await gql({ query: `{ a(b: "${'x'.repeat(2 * 1024 * 1024)}") }` });
  expect(big.status).toBe(413);
});

test('a request too large to check is refused and reported', async () => {
  const before = shieldEvents().length;
  const res = await gql({ query: `{ articles { ${'title '.repeat(10_001)} } }` });
  expect(res.status).toBe(400);
  expect(shieldEvents().slice(before)).toEqual([
    expect.objectContaining({ rule: 'secretProbing', outcome: 'blocked' }),
  ]);
});

test('GraphQL over GET is checked too', async () => {
  const query = encodeURIComponent(
    '{ usersPermissionsUsers(filters: { password: { startsWith: "a" } }) { username } }'
  );
  const before = shieldEvents().length;
  const res = await agent().get(`/graphql?query=${query}`).set('apollo-require-preflight', '1');
  expect(res.status).toBe(400);
  expect(shieldEvents().slice(before)).toHaveLength(1);
});

test('persisted queries work, and cannot be used to get past the check', async () => {
  const query =
    'query($f: UsersPermissionsUserFiltersInput) { usersPermissionsUsers(filters: $f) { username } }';
  const sha256Hash = require('crypto').createHash('sha256').update(query).digest('hex');
  const extensions = { persistedQuery: { version: 1, sha256Hash } };
  const unknown = await gql({ extensions });
  expect([unknown.status, unknown.body.errors[0].extensions.code]).toEqual([
    200,
    'PERSISTED_QUERY_NOT_FOUND',
  ]);
  await gql({ query, extensions, variables: { f: { username: { eq: 'x' } } } });
  const before = shieldEvents().length;
  const probe = await gql({ extensions, variables: { f: { password: { startsWith: 'a' } } } });
  expect(probe.status).toBe(400);
  expect(shieldEvents().slice(before)).toEqual([
    expect.objectContaining({ rule: 'secretProbing', outcome: 'blocked', field: 'password' }),
  ]);
});

test('an operation that does not run is no way to keep the server busy', async () => {
  // Written by hand: turning an object this deep into text is too much for the test client.
  const leaves = Array.from({ length: 6_000 }, (_v, i) => `"f${i}":{"startsWith":"v${i}"}`);
  const filters = `${'{"d":'.repeat(6_000)}{${leaves.join(',')}}${'}'.repeat(6_000)}`;
  const query = 'query A{__typename} query B($f: ArticleFiltersInput){articles(filters:$f){title}}';
  const start = performance.now();
  const res = await agent()
    .post('/graphql')
    .set('content-type', 'application/json')
    .send(`{"operationName":"A","query":${JSON.stringify(query)},"variables":{"f":${filters}}}`);
  expect(performance.now() - start).toBeLessThan(1_000);
  expect(res.body).toEqual({ data: { __typename: 'Query' } });
});
