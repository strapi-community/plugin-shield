'use strict';

const { start, stop, agent, createFirstAdmin, login } = require('./helpers/strapi');

let strapi;
let token;
beforeAll(async () => {
  strapi = await start();
  await createFirstAdmin();
  token = await login();
});
afterAll(() => stop());

const get = (url) => agent().get(url).set('authorization', `Bearer ${token}`);

test('no answer to a Super Admin mentions the plugin', async () => {
  const routes = strapi.server
    .listRoutes()
    .flatMap((layer) => (layer.stack ? [layer] : []))
    .concat(['admin', 'content-api'].flatMap((name) => strapi.server.api(name).listRoutes()));
  const paths = new Set(
    routes
      .filter(({ methods }) => methods.includes('GET'))
      .map(({ path }) => path)
      .filter((path) => !/[:(*]/.test(path))
  );
  expect(paths.size).toBeGreaterThan(30);
  const mentioning = [];
  for (const path of paths) {
    const res = await get(path);
    if (/shield/i.test(res.text + JSON.stringify(res.headers))) mentioning.push(path);
  }
  expect(mentioning).toEqual([]);
});

test.each([
  ['/admin/plugins', 'users-permissions'],
  ['/ADMIN/plugins/', 'users-permissions'],
  ['/admin/information', '@strapi/plugin-users-permissions'],
  ['/admin/debug-dump', 'users-permissions'],
])('%s still lists the other plugins', async (url, other) => {
  const res = await get(url);
  // Older versions have no debug dump.
  if (url.endsWith('debug-dump') && res.status === 404) return;
  expect(res.status).toBe(200);
  expect(res.text).toContain(other);
  expect(res.text).not.toMatch(/shield/i);
});

test('the lists Strapi keeps for itself are not touched', () => {
  expect(strapi.config.get('enabledPlugins').shield).toBeDefined();
  expect(Object.keys(strapi.config.get('info.dependencies'))).toContain(
    '@strapi-community/plugin-shield'
  );
});
