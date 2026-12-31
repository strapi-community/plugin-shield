export const RULE_NAMES = [
  'secretProbing',
  'passwordGuessing',
  'siteLoginGuessing',
  'resetAbuse',
  'accountTakeover',
  'patternedReads',
  'bulkRead',
  'newAdmin',
  'newCredential',
  'dataTransfer',
  'newLocation',
  'uploadBurst',
  'signupBurst',
] as const;
export type RuleName = (typeof RULE_NAMES)[number];

export const LEVELS = ['info', 'warning', 'urgent'] as const;
export type Level = (typeof LEVELS)[number];

export const CHANNEL_NAMES = [
  'email',
  'slack',
  'discord',
  'teams',
  'webhook',
  'notify',
  'log',
] as const;
export type ChannelName = (typeof CHANNEL_NAMES)[number];

export type Action = 'block' | 'contain' | 'none';

export interface RuleConfig {
  action: Action;
  /** On, off, or only these channels. Independent of `action`. */
  alert: boolean | ChannelName[];
  threshold?: number;
}

export interface SecretProbingConfig extends RuleConfig {
  extraFields: string[];
  ignoreRoutes: string[];
}

export interface BulkReadConfig extends RuleConfig {
  threshold: number;
  records: number;
}

type ThresholdRule =
  | 'passwordGuessing'
  | 'siteLoginGuessing'
  | 'resetAbuse'
  | 'patternedReads'
  | 'uploadBurst'
  | 'signupBurst';

export type RulesConfig = {
  [K in RuleName]: K extends ThresholdRule ? RuleConfig & { threshold: number } : RuleConfig;
} & { secretProbing: SecretProbingConfig; bulkRead: BulkReadConfig };

interface WithLevel {
  minLevel?: Level;
}

export type NotifyFunction = (event: SecurityEvent) => unknown;

export interface AlertsConfig {
  email?: WithLevel & { to: string[] };
  slack?: WithLevel & { url: string };
  discord?: WithLevel & { url: string };
  teams?: WithLevel & { url: string };
  webhook?: WithLevel & { url: string; secret?: string };
  notify?: NotifyFunction;
  log?: WithLevel;
}

export interface ShieldConfig {
  mode: 'observe' | 'protect';
  lockdown: { enabled: boolean; admins: string[]; allowRoutes: string[] };
  release?: string;
  alerts: AlertsConfig;
  rules: RulesConfig;
}

export interface EventAccount {
  kind: 'admin' | 'site';
  id?: string;
  email?: string;
}

/**
 * What an alert carries. It never holds a searched value, a password, a token or a
 * request body: alerts leave the server, and those are what an attacker is after.
 */
export interface SecurityEvent {
  version: 1;
  id: string;
  rule: RuleName;
  level: Level;
  /** ISO time. */
  at: string;
  outcome: 'blocked' | 'contained' | 'none';
  count: number;
  account?: EventAccount;
  route?: string;
  field?: string;
  address?: string;
  message: string;
  nextStep: string;
}

export type NewEvent = Omit<SecurityEvent, 'version' | 'id' | 'at' | 'count'>;
