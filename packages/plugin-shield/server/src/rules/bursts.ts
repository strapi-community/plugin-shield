import type { Context } from 'koa';

import { callerOf } from '../core/caller';
import type { GraphqlReader } from '../core/graphql';
import { findPath, isUnder, pathOf } from '../core/paths';
import { succeeded, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import { createSiteAuth } from '../core/site-auth';
import type { Runtime } from '../runtime';

const TEN_MINUTES = 10 * 60_000;

export const bursts = (
  { config, counters, dispatcher }: Runtime,
  areas: Areas,
  graphqlOf: GraphqlReader
): Rule => {
  const { uploadBurst, signupBurst } = config.rules;
  const rest = areas.rest === '/' ? '' : areas.rest;
  const { signUps } = createSiteAuth(areas);
  const uploads = [`${rest}/upload`, '/upload'];
  /** Managing files is not uploading them. */
  const managing =
    /^\/upload\/(actions(?!\/upload-from-urls)|folders|folder-structure|configuration|settings)(\/|$)/;

  const countSignUps = (ctx: Context, count: number) => {
    if (count === 0 || counters.hit('sign-ups:all', TEN_MINUTES, count) < signupBurst.threshold)
      return;
    dispatcher.report({
      rule: 'signupBurst',
      level: 'warning',
      outcome: 'none',
      ...describe(ctx),
      message: 'Many people signed up to the site within 10 minutes.',
      nextStep:
        'If nobody can explain it, turn off sign-ups in the settings of your user plugin, or require email confirmation.',
    });
  };

  return {
    name: 'bursts',
    async after(ctx, error) {
      if (areas.isGraphql(ctx)) {
        const operations = (await graphqlOf(ctx))?.operations ?? [];
        const names = operations.flatMap(({ type, rootFields }) =>
          type === 'mutation' ? rootFields : []
        );
        if (succeeded(ctx, error))
          countSignUps(ctx, names.filter(({ name }) => name === 'register').length);
        return;
      }
      if (ctx.method !== 'POST') return;

      const path = pathOf(ctx);
      if (findPath(ctx, (name) => signUps.has(name)) && succeeded(ctx, error)) countSignUps(ctx, 1);

      const isUpload = uploads.some((prefix) => isUnder(path, prefix)) && !managing.test(path);
      if (
        !isUpload ||
        counters.hit(`uploads:${callerOf(ctx)}`, TEN_MINUTES) < uploadBurst.threshold
      )
        return;
      dispatcher.report({
        rule: 'uploadBurst',
        level: 'warning',
        outcome: 'none',
        ...describe(ctx),
        message: 'One caller sent many uploads within 10 minutes.',
        nextStep:
          'Look at the newest files in the Media Library, and check which roles and tokens may upload.',
      });
    },
  };
};
