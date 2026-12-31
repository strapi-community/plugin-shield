import type { Context } from 'koa';

import { rememberToken } from '../containment';
import { signedInAdmin } from '../core/caller';
import { notesOf } from '../core/notes';
import { isUnder, pathOf } from '../core/paths';
import { succeeded, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import type { Runtime } from '../runtime';

const CREDENTIALS: Record<string, string> = {
  'admin::api-token': 'API token',
  'admin::transfer-token': 'transfer token',
  'strapi::webhook': 'webhook',
};
/** Strapi writes these by itself whenever a token is used. */
const BOOKKEEPING = new Set(['lastUsedAt', 'updatedAt']);

interface Event {
  model: { uid: string };
  params: { data?: Record<string, unknown>; where?: { id?: string | number } };
  result?: { id?: string | number };
}

/**
 * Watches the database, not the routes: that catches a new admin or token however it was made,
 * and it works on versions whose events do not cover these.
 */
export const watchChanges = (runtime: Runtime) => {
  const { strapi, dispatcher } = runtime;
  const report = (rule: 'newAdmin' | 'newCredential', what: string) => {
    const ctx = strapi.requestContext.get() as Context | undefined;
    // Outside of a request, this is Strapi or the project's own code at work.
    if (!ctx) return;
    dispatcher.report({
      rule,
      level: 'info',
      outcome: 'none',
      account: signedInAdmin(ctx),
      ...describe(ctx),
      message: what,
      nextStep:
        'Nothing to do if one of your admins meant to do this. Otherwise undo it, and check that admin account.',
    });
  };

  strapi.db.lifecycles.subscribe({
    models: ['admin::user', ...Object.keys(CREDENTIALS)],
    afterCreate({ model, result }: Event) {
      const name = CREDENTIALS[model.uid];
      const ctx = strapi.requestContext.get() as Context | undefined;
      if (ctx && result?.id !== undefined && model.uid.endsWith('-token')) {
        notesOf(ctx).tokens.push({ uid: model.uid, id: result.id });
      }
      if (name) report('newCredential', `A ${name} was created.`);
      else report('newAdmin', 'An admin account was created.');
    },
    afterUpdate({ model, params }: Event) {
      const changed = Object.keys(params.data ?? {}).filter((key) => !BOOKKEEPING.has(key));
      const name = CREDENTIALS[model.uid];
      const ctx = strapi.requestContext.get() as Context | undefined;
      if (ctx && !name && changed.includes('password') && params.where?.id !== undefined)
        notesOf(ctx).passwords.add(String(params.where.id));
      if (name && changed.length > 0) report('newCredential', `A ${name} was changed.`);
      if (!name && changed.includes('roles'))
        report('newAdmin', 'The roles of an admin account were changed.');
    },
  } as never);
};

export const changes = (runtime: Runtime, areas: Areas): Rule => {
  const { dispatcher } = runtime;
  const transfer = `${areas.admin}/transfer/runner`;
  const roles = `${areas.admin}/roles`;

  return {
    name: 'changes',
    before(ctx) {
      if (!isUnder(pathOf(ctx), transfer)) return;
      dispatcher.report({
        rule: 'dataTransfer',
        level: 'warning',
        outcome: 'none',
        ...describe(ctx),
        message:
          'Someone opened a remote data transfer. With a valid token, it can copy or replace everything in this project.',
        nextStep:
          'If this was not you, delete the transfer tokens in Settings and turn off remote transfers.',
      });
    },
    async after(ctx, error) {
      const admin = signedInAdmin(ctx);
      if (admin) {
        for (const { uid, id } of notesOf(ctx).tokens)
          await rememberToken(runtime, admin.id, uid, id);
      }

      const path = pathOf(ctx);
      if (
        ctx.method !== 'PUT' ||
        !isUnder(path, roles) ||
        !path.endsWith('/permissions') ||
        !succeeded(ctx, error)
      )
        return;
      dispatcher.report({
        rule: 'newAdmin',
        level: 'info',
        outcome: 'none',
        account: signedInAdmin(ctx),
        ...describe(ctx),
        message: 'The permissions of an admin role were changed.',
        nextStep:
          'Nothing to do if one of your admins meant to do this. Otherwise undo it, and check that admin account.',
      });
    },
  };
};
