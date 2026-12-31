import type { RuleName, SecurityEvent } from '../types';

const TITLES: Record<RuleName, string> = {
  secretProbing: 'Someone is trying to read password or token fields',
  passwordGuessing: 'An admin password is being guessed',
  siteLoginGuessing: 'Passwords are being guessed',
  resetAbuse: 'Password resets are being abused',
  accountTakeover: 'An admin account may be taken over',
  patternedReads: 'Unusual repeated reads',
  bulkRead: 'A large amount of data is being read',
  newAdmin: 'Admin access changed',
  newCredential: 'A token or webhook changed',
  dataTransfer: 'A data transfer started',
  newLocation: 'An admin logged in from a new browser',
  uploadBurst: 'Unusually many uploads',
  signupBurst: 'Unusually many sign-ups',
};

const OUTCOMES = {
  blocked: 'Blocked',
  contained: 'Account cut off',
  none: 'Nothing was blocked',
} as const;

export const title = (event: SecurityEvent) =>
  event.outcome === 'contained' ? 'An admin account was cut off' : TITLES[event.rule];

/** The parts of an event as label and value, in reading order. */
export const facts = (event: SecurityEvent, summary: boolean): [string, string][] => {
  const { account } = event;
  const who =
    account && [account.email, account.id && `id ${account.id}`].filter(Boolean).join(', ');
  const rows: [string, string | undefined][] = [
    ['Result', OUTCOMES[event.outcome]],
    [account?.kind === 'site' ? 'Site user' : 'Admin', who],
    ['Request', event.route],
    ['Field', event.field],
    ['Address (can be forged)', event.address],
    ['Times', summary ? `${event.count} so far` : undefined],
    ['When', event.at],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
};

/** Keeps the escaping for chat tools that read markdown in one place. */
export const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}[\]()<>#|~@]/g, '\\$&');
