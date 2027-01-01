'use strict';

const { start, stop, agent, createFirstAdmin, login } = require('./helpers/strapi');

let strapi;
beforeAll(async () => {
  strapi = await start();
  await createFirstAdmin();
});
afterAll(() => stop());

test('the table exists, is not a content type and no admin screen lists it', async () => {
  expect(await strapi.db.query('strapi::shield-state').findMany({})).toEqual([
    expect.objectContaining({ key: 'meta:installedAt' }),
  ]);
  expect(Object.keys(strapi.contentTypes).filter((uid) => uid.includes('shield'))).toEqual([]);
  const token = await login();
  for (const url of ['/content-manager/content-types', '/content-type-builder/content-types']) {
    const res = await agent().get(url).set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(/shield/i);
  }
});

test('state survives a table emptied by a data import', async () => {
  const { state } = strapi.plugin('shield').service('runtime').get();
  await state.update('1', { epoch: 2 });
  const query = strapi.db.query('strapi::shield-state');
  expect(await query.count({ where: { key: 'account:1' } })).toBe(1);
  await query.deleteMany({});
  await state.sync();
  expect(await query.findMany({ where: { key: 'account:1' } })).toEqual([
    expect.objectContaining({ value: { value: { epoch: 2 } } }),
  ]);
});
