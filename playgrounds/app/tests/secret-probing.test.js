'use strict';

const { start, stop, agent, logs, shieldEvents } = require('./helpers/strapi');

const PROBE = '/api/articles?filters[createdBy][resetPasswordToken][$startsWith]=s3cretValue';
let events;
const boot = async (shield = {}) => {
  events = [];
  const strapi = await start({
    shield: { alerts: { notify: (event) => events.push(event) }, ...shield },
  });
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'public' } });
  await strapi.db.query('plugin::users-permissions.permission').create({
    data: { action: 'api::article.article.find', role: role.id },
  });
  return strapi;
};
afterEach(() => stop());

test('a blocked probe looks exactly like a query Strapi refuses itself', async () => {
  await boot({ mode: 'observe' });
  const own = await agent().get(PROBE).set('origin', 'https://site.example');
  expect(own.status).toBe(400);
  expect(events).toEqual([expect.objectContaining({ rule: 'secretProbing', outcome: 'none' })]);
  await stop();

  await boot();
  const res = await agent().get(PROBE).set('origin', 'https://site.example');
  expect(res.status).toBe(400);
  expect(res.body).toEqual(own.body);
  const names = (response) => Object.keys(response.headers).sort();
  expect(names(res)).toEqual(names(own));
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    rule: 'secretProbing',
    outcome: 'blocked',
    level: 'warning',
    field: 'resetPasswordToken',
    route: 'GET /api/articles',
  });
  expect(JSON.stringify(events)).not.toContain('s3cretValue');
  expect(
    logs()
      .filter(({ text }) => text.startsWith('shield event'))
      .join()
  ).not.toContain('s3cretValue');

  expect((await agent().get('/API/articles/?filters[createdBy][password][$gt]=a')).status).toBe(
    400
  );
  expect(events).toHaveLength(1); // The same route within 15 minutes is one alert...
  expect(shieldEvents().at(-1)).toMatchObject({ field: 'password', outcome: 'blocked' }); // ...and its own log line.

  expect((await agent().get('/api/articles?filters[title][$eq]=password')).status).toBe(200);
});

test('an ignored route is left to Strapi', async () => {
  await boot({ rules: { secretProbing: { ignoreRoutes: ['GET /api/articles'] } } });
  await agent().get(PROBE);
  expect(events).toEqual([]);
});

test('a rule that breaks lets the request through and is logged once', async () => {
  const strapi = await boot();
  const { counters, dispatcher } = strapi.plugin('shield').service('runtime').get();
  expect(counters).toBeDefined();
  dispatcher.report = () => {
    throw new Error('broken');
  };
  const res = await agent().get(PROBE);
  expect(res.status).toBe(400);
  await agent().get(PROBE);
  expect((await agent().get('/api/articles')).status).toBe(200);
  expect(
    logs().filter(({ text }) => text.includes('shield: rule secretProbing failed'))
  ).toHaveLength(1);
});
