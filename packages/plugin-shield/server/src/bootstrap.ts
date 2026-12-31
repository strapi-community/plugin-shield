import type { Core } from '@strapi/types';

import { unknownVariables } from './config/resolve';
import { containment } from './containment';
import { createBrowsers } from './core/browser';
import { createGraphqlReader } from './core/graphql';
import { loadGraphqlTools } from './core/graphql-tools';
import { createIdentity } from './core/identity';
import { createPipeline, loadStrapiErrors } from './core/pipeline';
import { createAreas } from './core/request';
import { keepAdminsOut, lockdownRule, startLockdown } from './lockdown';
import { hide } from './hide';
import { getConfig } from './register';
import { release, releaseRule } from './release';
import { adminBrowser } from './rules/admin-browser';
import { bursts } from './rules/bursts';
import { changes, watchChanges } from './rules/changes';
import { loginGuessing } from './rules/login-guessing';
import { createRecordCounter, reads } from './rules/reads';
import { resetAbuse } from './rules/reset-abuse';
import { passwordFields, tokenFields } from './rules/secret-field';
import { secretProbing } from './rules/secret-probing';
import { startRuntime } from './runtime';

export const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  const config = getConfig();
  loadStrapiErrors(strapi);
  const runtime = await startRuntime(strapi, config);
  await startLockdown(runtime);
  await release(runtime);
  const areas = createAreas(runtime);

  const identity = createIdentity(runtime);
  const browsers = createBrowsers(runtime);
  if (!browsers.usable) {
    strapi.log.warn(
      'shield: the admin panel runs on another domain, so admin browsers cannot be recognised. Password guessing and takeovers are reported but not stopped.'
    );
  }

  const schemas = [strapi.contentTypes, strapi.components] as never;
  const secretFields = [
    ...config.rules.secretProbing.extraFields,
    ...passwordFields(schemas),
    ...tokenFields(schemas),
  ];
  const bodyParser = strapi.plugin('graphql')?.config('bodyParserConfig');
  const graphqlOf = createGraphqlReader(
    loadGraphqlTools(strapi),
    secretFields,
    typeof bodyParser === 'object' && bodyParser !== null ? bodyParser : undefined
  );

  const recordsOf = createRecordCounter(runtime);
  watchChanges(runtime);
  if (config.lockdown.enabled) keepAdminsOut(strapi);

  // Plugins bootstrap after Strapi has mounted the project's middlewares and before its router.
  // From here, a refusal gets the headers, the error format and the log line of any other error.
  strapi.server.use(
    createPipeline(runtime, [
      ...(config.lockdown.enabled ? [lockdownRule(runtime, areas, graphqlOf)] : []),
      secretProbing(runtime, areas, graphqlOf, secretFields),
      releaseRule(runtime, areas),
      containment(runtime, areas, identity, browsers, recordsOf),
      loginGuessing(runtime, areas, browsers, graphqlOf),
      resetAbuse(runtime, areas, browsers, graphqlOf),
      reads(runtime, areas, graphqlOf, recordsOf),
      bursts(runtime, areas, graphqlOf),
      changes(runtime, areas),
      hide(areas),
      adminBrowser(runtime, areas, identity, browsers),
    ]) as never
  );

  // The admin panel never shows this plugin, so this line is how an owner knows it runs.
  strapi.log.info(
    `shield active (mode: ${config.mode}, lockdown: ${config.lockdown.enabled ? 'on' : 'off'})`
  );
  for (const name of unknownVariables(process.env))
    strapi.log.warn(`shield: ${name} is not a setting, and changes nothing`);
  const { log: _log, ...channels } = config.alerts;
  if (Object.keys(channels).length === 0) {
    strapi.log.warn('shield: no alert channel is set, so events only go to this log');
  }
};
