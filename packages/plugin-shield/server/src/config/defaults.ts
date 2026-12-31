import type { RulesConfig } from '../types';

/** Thresholds are starting points. Projects tune them after a while in `observe` mode. */
export const defaultRules = (): RulesConfig => ({
  secretProbing: { action: 'block', alert: true, extraFields: [], ignoreRoutes: [] },
  passwordGuessing: { action: 'block', alert: true, threshold: 10 },
  siteLoginGuessing: { action: 'none', alert: true, threshold: 10 },
  resetAbuse: { action: 'block', alert: true, threshold: 5 },
  accountTakeover: { action: 'contain', alert: true },
  patternedReads: { action: 'none', alert: true, threshold: 50 },
  bulkRead: { action: 'none', alert: true, threshold: 20, records: 1000 },
  newAdmin: { action: 'none', alert: true },
  newCredential: { action: 'none', alert: true },
  dataTransfer: { action: 'none', alert: true },
  newLocation: { action: 'none', alert: false },
  uploadBurst: { action: 'none', alert: true, threshold: 50 },
  signupBurst: { action: 'none', alert: false, threshold: 20 },
});
