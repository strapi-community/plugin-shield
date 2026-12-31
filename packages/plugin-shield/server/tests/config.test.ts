import { resolveConfig, unknownVariables } from '../src/config/resolve';

test('the defaults', () => {
  const c = resolveConfig({}, {});
  expect(c.mode).toBe('protect');
  expect(c.lockdown).toEqual({ enabled: false, admins: [], allowRoutes: [] });
  expect(c.rules.secretProbing).toEqual({
    action: 'block',
    alert: true,
    extraFields: [],
    ignoreRoutes: [],
  });
  expect(c.rules.passwordGuessing).toEqual({ action: 'block', alert: true, threshold: 10 });
  expect(c.rules.siteLoginGuessing).toEqual({ action: 'none', alert: true, threshold: 10 });
  expect(c.rules.resetAbuse).toEqual({ action: 'block', alert: true, threshold: 5 });
  expect(c.rules.accountTakeover).toEqual({ action: 'contain', alert: true });
  expect(c.rules.patternedReads).toEqual({ action: 'none', alert: true, threshold: 50 });
  expect(c.rules.bulkRead).toEqual({ action: 'none', alert: true, threshold: 20, records: 1000 });
  expect(c.rules.newLocation).toEqual({ action: 'none', alert: false });
  expect(c.rules.uploadBurst).toEqual({ action: 'none', alert: true, threshold: 50 });
  expect(c.rules.signupBurst).toEqual({ action: 'none', alert: false, threshold: 20 });
  for (const rule of ['newAdmin', 'newCredential', 'dataTransfer'] as const) {
    expect(c.rules[rule]).toEqual({ action: 'none', alert: true });
  }
});

test('environment wins over the file', () => {
  const c = resolveConfig(
    {
      mode: 'protect',
      release: 'file@example.com',
      rules: { bulkRead: { alert: true } },
      alerts: { slack: { url: 'https://file' } },
    },
    {
      SHIELD_MODE: 'observe',
      SHIELD_RULE_BULK_READ_ALERT: 'false',
      SHIELD_RULE_PASSWORD_GUESSING_ALERT: 'slack,email',
      SHIELD_RULE_PASSWORD_GUESSING_THRESHOLD: '25',
      SHIELD_RULE_SECRET_PROBING_ACTION: 'none',
      SHIELD_LOCKDOWN: 'true',
      SHIELD_LOCKDOWN_ADMINS: ' Ana@Example.com ,bo@example.com',
      SHIELD_RELEASE: 'ana@example.com',
      SHIELD_SLACK_URL: 'https://hooks.slack.test/x',
      SHIELD_EMAIL_TO: 'a@example.com, b@example.com',
    }
  );
  expect(c.mode).toBe('observe');
  expect(c.rules.bulkRead.alert).toBe(false);
  expect(c.rules.passwordGuessing).toEqual({
    action: 'block',
    alert: ['slack', 'email'],
    threshold: 25,
  });
  expect(c.rules.secretProbing.action).toBe('none');
  expect(c.lockdown).toEqual({
    enabled: true,
    admins: ['ana@example.com', 'bo@example.com'],
    allowRoutes: [],
  });
  expect(c.release).toBe('ana@example.com');
  expect(c.alerts.slack).toEqual({ url: 'https://hooks.slack.test/x' });
  expect(c.alerts.email).toEqual({ to: ['a@example.com', 'b@example.com'] });
});

test('an empty variable is ignored, except the lockdown admin list', () => {
  const c = resolveConfig(
    { mode: 'observe', lockdown: { admins: ['a@example.com'] } },
    { SHIELD_MODE: '', SHIELD_SLACK_URL: '', SHIELD_LOCKDOWN_ADMINS: '' }
  );
  expect(c.mode).toBe('observe');
  expect(c.alerts.slack).toBeUndefined();
  expect(c.lockdown.admins).toEqual([]);
});

test('a channel left without a target in the file is off', () => {
  const c = resolveConfig(
    { alerts: { slack: { url: undefined }, webhook: { url: undefined } } },
    {}
  );
  expect(c.alerts).toEqual({});
});

test.each([
  [{ mode: 'on' }, {}, 'mode'],
  [{ unknown: 1 }, {}, 'unknown'],
  [{ rules: { nope: {} } }, {}, 'rules.nope'],
  [{ rules: { bulkRead: { action: 'block' } } }, {}, 'rules.bulkRead.action'],
  [{ rules: { bulkRead: { threshold: 0 } } }, {}, 'rules.bulkRead.threshold'],
  [{ rules: { newAdmin: { threshold: 5 } } }, {}, 'rules.newAdmin.threshold'],
  [{ rules: { secretProbing: { alert: ['pager'] } } }, {}, 'rules.secretProbing.alert'],
  [{ alerts: { slack: { url: 'not a url' } } }, {}, 'alerts.slack.url'],
  [{ alerts: { email: { to: ['x'], minLevel: 'loud' } } }, {}, 'alerts.email.minLevel'],
  [{ alerts: { notify: 'x' } }, {}, 'alerts.notify'],
  [{ lockdown: { allowRoutes: ['/api/x'] } }, {}, 'lockdown.allowRoutes'],
  [{ lockdown: { allowRoutes: ['POST /api/hooks/:id'] } }, {}, 'lockdown.allowRoutes'],
  [{}, { SHIELD_LOCKDOWN: 'maybe' }, 'SHIELD_LOCKDOWN'],
  [{}, { SHIELD_RULE_BULK_READ_THRESHOLD: 'x' }, 'rules.bulkRead.threshold'],
])('invalid config %j %j names the setting', (cfg, env, path) => {
  expect(() => resolveConfig(cfg, env)).toThrow(`shield: invalid setting "${path}"`);
});

test('an error never repeats the value, which may be a secret', () => {
  expect(() => resolveConfig({ alerts: { slack: { url: 'hooks/T0/SECRET' } } }, {})).toThrow(
    expect.not.objectContaining({ message: expect.stringContaining('SECRET') })
  );
});

test('a misspelled variable is noticed', () => {
  const known = {
    SHIELD_MODE: 'observe',
    SHIELD_LOCKDOWN_ADMINS: '',
    SHIELD_WEBHOOK_SECRET: 's',
    SHIELD_RULE_BULK_READ_ALERT: 'false',
    SHIELD_RULE_BULK_READ_THRESHOLD: '1',
    PATH: '/bin',
  };
  expect(unknownVariables(known)).toEqual([]);
  const wrong = ['SHIELD_MOD', 'SHIELD_LOCKDOWN_ADMIN', 'SHIELD_RULE_BULKREAD_ALERT'];
  expect(unknownVariables(Object.fromEntries(wrong.map((name) => [name, 'x'])))).toEqual(wrong);
});
