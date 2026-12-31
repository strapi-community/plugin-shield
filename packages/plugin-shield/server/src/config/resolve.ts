import {
  CHANNEL_NAMES,
  LEVELS,
  RULE_NAMES,
  type AlertsConfig,
  type ChannelName,
  type RuleName,
  type ShieldConfig,
} from '../types';
import { defaultRules } from './defaults';

type Env = Record<string, string | undefined>;
type Dict = Record<string, unknown>;

/** Names the setting and never its value, which may be a secret such as a webhook address. */
const fail = (path: string, reason: string): never => {
  throw new Error(`shield: invalid setting "${path}": ${reason}`);
};

const asDict = (value: unknown, path: string): Dict => {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) return fail(path, 'must be an object');
  return value as Dict;
};

const onlyKeys = (value: Dict, allowed: readonly string[], path: string) => {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(path ? `${path}.${key}` : key, 'unknown setting');
  }
};

const strings = (value: unknown, path: string): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return fail(path, 'must be a list of strings');
  }
  return value as string[];
};

const split = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const parseBoolean = (value: string, path: string): boolean => {
  const text = value.trim().toLowerCase();
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return fail(path, 'must be true or false');
};

const checkUrl = (value: unknown, path: string): string => {
  const isHttp = typeof value === 'string' && /^https?:\/\//.test(value) && URL.canParse(value);
  return isHttp ? value : fail(path, 'must be an http(s) address');
};

/** `bulkRead` becomes `BULK_READ`. */
const constantCase = (name: string) => name.replace(/([A-Z])/g, '_$1').toUpperCase();

const resolveRules = (input: unknown, env: Env): ShieldConfig['rules'] => {
  const file = asDict(input, 'rules');
  onlyKeys(file, RULE_NAMES, 'rules');
  const rules = defaultRules();

  for (const name of RULE_NAMES) {
    const path = `rules.${name}`;
    const defaults = rules[name] as unknown as Dict;
    const rule: Dict = { ...defaults, ...asDict(file[name], path) };
    onlyKeys(rule, Object.keys(defaults), path);

    const prefix = `SHIELD_RULE_${constantCase(name)}`;
    const action = env[`${prefix}_ACTION`];
    const alert = env[`${prefix}_ALERT`];
    const threshold = env[`${prefix}_THRESHOLD`];
    if (action) rule.action = action;
    if (alert) {
      rule.alert = /^(true|false|1|0)$/i.test(alert) ? parseBoolean(alert, path) : split(alert);
    }
    if (threshold) {
      if (!('threshold' in defaults)) fail(`${path}.threshold`, 'this rule has no threshold');
      rule.threshold = Number(threshold);
    }

    if (rule.action !== defaults.action && rule.action !== 'none') {
      const options = defaults.action === 'none' ? '"none"' : `"${defaults.action}" or "none"`;
      fail(`${path}.action`, `must be ${options}`);
    }
    if (typeof rule.alert !== 'boolean') {
      const channels = strings(rule.alert, `${path}.alert`);
      if (channels.some((channel) => !CHANNEL_NAMES.includes(channel as ChannelName))) {
        fail(`${path}.alert`, `must be true, false or any of ${CHANNEL_NAMES.join(', ')}`);
      }
    }
    for (const key of ['threshold', 'records']) {
      if (key in defaults && !(Number.isInteger(rule[key]) && (rule[key] as number) > 0)) {
        fail(`${path}.${key}`, 'must be a whole number above 0');
      }
    }
    for (const key of ['extraFields', 'ignoreRoutes']) {
      if (key in defaults) strings(rule[key], `${path}.${key}`);
    }
    if (name === 'secretProbing') checkRoutes(rule.ignoreRoutes, `${path}.ignoreRoutes`);

    (rules as Record<RuleName, unknown>)[name] = rule;
  }

  return rules;
};

const checkRoutes = (value: unknown, path: string): string[] => {
  const routes = strings(value, path);
  if (routes.some((route) => !/^[A-Z]+ \/\S*$/.test(route))) {
    fail(path, 'each route must look like "POST /api/payments/webhook"');
  }
  if (routes.some((route) => route.includes('/:'))) {
    fail(path, 'use "/*" for everything under a path, not a parameter such as ":id"');
  }
  return routes;
};

const resolveAlerts = (input: unknown, env: Env): AlertsConfig => {
  const file = asDict(input, 'alerts');
  onlyKeys(file, CHANNEL_NAMES, 'alerts');
  const alerts: Dict = {};

  const read = (name: ChannelName, keys: string[], overrides: Dict) => {
    const path = `alerts.${name}`;
    const channel: Dict = { ...asDict(file[name], path) };
    onlyKeys(channel, [...keys, 'minLevel'], path);
    for (const [key, value] of Object.entries(overrides)) if (value) channel[key] = value;
    for (const key of Object.keys(channel)) if (channel[key] === undefined) delete channel[key];
    if (channel.minLevel !== undefined && !LEVELS.includes(channel.minLevel as never)) {
      fail(`${path}.minLevel`, `must be one of ${LEVELS.join(', ')}`);
    }
    return channel;
  };

  for (const name of ['slack', 'discord', 'teams', 'webhook'] as const) {
    const prefix = `SHIELD_${name.toUpperCase()}`;
    const isWebhook = name === 'webhook';
    const channel = read(name, isWebhook ? ['url', 'secret'] : ['url'], {
      url: env[`${prefix}_URL`],
      ...(isWebhook ? { secret: env[`${prefix}_SECRET`] } : {}),
    });
    // `url: env('SHIELD_SLACK_URL')` with the variable unset means the channel is off.
    if (!channel.url) continue;
    checkUrl(channel.url, `alerts.${name}.url`);
    if (channel.secret !== undefined && typeof channel.secret !== 'string') {
      fail(`alerts.${name}.secret`, 'must be a string');
    }
    alerts[name] = channel;
  }

  const email = read('email', ['to'], { to: env.SHIELD_EMAIL_TO && split(env.SHIELD_EMAIL_TO) });
  if (strings(email.to, 'alerts.email.to').length > 0) alerts.email = email;

  if (file.log !== undefined) alerts.log = read('log', [], {});

  if (file.notify !== undefined) {
    if (typeof file.notify !== 'function') fail('alerts.notify', 'must be a function');
    alerts.notify = file.notify;
  }

  return alerts as AlertsConfig;
};

const resolveLockdown = (input: unknown, env: Env): ShieldConfig['lockdown'] => {
  const file = asDict(input, 'lockdown');
  onlyKeys(file, ['enabled', 'admins', 'allowRoutes'], 'lockdown');
  if (file.enabled !== undefined && typeof file.enabled !== 'boolean') {
    fail('lockdown.enabled', 'must be true or false');
  }

  // An empty list is a real answer here ("nobody"), so a set but empty variable counts.
  const admins =
    env.SHIELD_LOCKDOWN_ADMINS !== undefined
      ? split(env.SHIELD_LOCKDOWN_ADMINS)
      : strings(file.admins, 'lockdown.admins');

  return {
    enabled: env.SHIELD_LOCKDOWN
      ? parseBoolean(env.SHIELD_LOCKDOWN, 'SHIELD_LOCKDOWN')
      : file.enabled === true,
    admins: admins.map((email) => email.trim().toLowerCase()),
    allowRoutes: checkRoutes(file.allowRoutes, 'lockdown.allowRoutes'),
  };
};

/** The project's configuration, with environment variables winning over the file. */
export const resolveConfig = (fileConfig: unknown, env: Env): ShieldConfig => {
  const file = asDict(fileConfig, 'config');
  onlyKeys(file, ['mode', 'lockdown', 'release', 'alerts', 'rules'], '');

  const mode = env.SHIELD_MODE || (file.mode ?? 'protect');
  if (mode !== 'observe' && mode !== 'protect') fail('mode', 'must be "observe" or "protect"');

  const release = env.SHIELD_RELEASE || file.release;
  if (release !== undefined && typeof release !== 'string') fail('release', 'must be an email');

  return {
    mode: mode as ShieldConfig['mode'],
    lockdown: resolveLockdown(file.lockdown, env),
    ...(release ? { release: release as string } : {}),
    alerts: resolveAlerts(file.alerts, env),
    rules: resolveRules(file.rules, env),
  };
};

const VARIABLES = new Set([
  ...['MODE', 'LOCKDOWN', 'LOCKDOWN_ADMINS', 'RELEASE', 'EMAIL_TO', 'WEBHOOK_SECRET'],
  ...['SLACK_URL', 'DISCORD_URL', 'TEAMS_URL', 'WEBHOOK_URL'],
  ...RULE_NAMES.flatMap((name) =>
    ['ACTION', 'ALERT', 'THRESHOLD'].map((setting) => `RULE_${constantCase(name)}_${setting}`)
  ),
]);

/** Variables that look like a setting and are none. A typo here would otherwise go unnoticed. */
export const unknownVariables = (env: Env): string[] =>
  Object.keys(env).filter(
    (name) => name.startsWith('SHIELD_') && !VARIABLES.has(name.slice('SHIELD_'.length))
  );
