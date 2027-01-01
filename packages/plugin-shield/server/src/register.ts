import type { Core } from '@strapi/types';

import { resolveConfig } from './config/resolve';
import { lockdownGate } from './lockdown';
import { tableModel } from './table';
import type { ShieldConfig } from './types';

let config: ShieldConfig | undefined;

/** The configuration read by `register`. Every later step uses this one copy. */
export const getConfig = (): ShieldConfig => {
  if (!config) throw new Error('shield: used before Strapi registered its plugins');
  return config;
};

export const register = ({ strapi }: { strapi: Core.Strapi }) => {
  config = resolveConfig(strapi.config.get('plugin::shield'), process.env);
  if (config.lockdown.enabled) {
    // Lockdown is meant for an attack in progress. Watching only would defeat it.
    config.mode = 'protect';
    strapi.server.use(lockdownGate(config.lockdown) as never);
  }
  strapi.get('models').add(tableModel);
};
