'use strict';

const { start, stop, logs, agent } = require('./helpers/strapi');

afterEach(() => stop());

const mentions = () => logs().filter(({ text }) => /shield/i.test(text));

test('says once that it is active, and warns when no alert channel is set', async () => {
  await start();
  expect(mentions().map(({ level, text }) => `${level}: ${text}`)).toEqual([
    'info: shield active (mode: protect, lockdown: off)',
    expect.stringMatching(/^warn: shield: no alert channel is set/),
  ]);
  expect((await agent().get('/_health')).status).toBe(204);
});

test('reports mode and lockdown, without a warning when a channel is set', async () => {
  await start({
    shield: { alerts: { notify() {} } },
    env: { SHIELD_MODE: 'observe', SHIELD_LOCKDOWN: 'true' },
  });
  expect(mentions().map(({ text }) => text)).toEqual([
    'shield active (mode: protect, lockdown: on)',
  ]);
});

test('an invalid setting stops startup and names it', async () => {
  await expect(start({ shield: { rules: { nope: {} } } })).rejects.toThrow('rules.nope');
});
