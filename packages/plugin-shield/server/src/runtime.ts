import { randomUUID } from 'node:crypto';

import type { Core } from '@strapi/types';

import { createChannels } from './alerts/channels';
import { createDispatcher, type Dispatcher } from './alerts/dispatcher';
import { createCounters, type Counters } from './core/counters';
import { createState, type State } from './core/state';
import { createStateDb } from './table';
import type { ShieldConfig } from './types';

/** What every rule works with. */
export interface Runtime {
  strapi: Core.Strapi;
  config: ShieldConfig;
  counters: Counters;
  state: State;
  dispatcher: Dispatcher;
  now(): number;
}

let runtime: Runtime | undefined;

/** Undefined until Strapi has bootstrapped, which is before it takes requests. */
export const getRuntime = () => runtime;

export const startRuntime = async (strapi: Core.Strapi, config: ShieldConfig): Promise<Runtime> => {
  const now = () => Date.now();
  const state = createState({
    db: createStateDb(strapi),
    now,
    instanceId: randomUUID(),
    log: strapi.log,
  });
  await state.load();
  if (!state.meta.get('installedAt')) await state.meta.set('installedAt', now());
  state.start();
  const dispatcher = createDispatcher({
    config,
    channels: createChannels({ alerts: config.alerts, strapi, now }),
    now,
    log: strapi.log,
  });
  runtime = { strapi, config, counters: createCounters({ now }), state, dispatcher, now };
  return runtime;
};

export const stopRuntime = async () => {
  const current = runtime;
  runtime = undefined;
  current?.state.stop();
  await current?.dispatcher.stop();
};
