import type { Context } from 'koa';

import type { Browsers } from '../core/browser';
import type { Identity } from '../core/identity';
import { pathOf } from '../core/paths';
import { succeeded, type Rule } from '../core/pipeline';
import type { Areas } from '../core/request';
import { isRecent } from '../core/state';
import type { Runtime } from '../runtime';

const WEEK = 7 * 24 * 60 * 60_000;

/**
 * Keeps the list of known browsers honest outside of logging in.
 *
 * - Admins who were already logged in when the plugin was installed have their browser
 *   remembered, or all of them would count as new. Only in the first week, and never for an
 *   account under attack: otherwise a stolen session would make its browser a known one.
 * - A changed password forgets every browser, except the one that changed it.
 */
export const adminBrowser = (
  { state, now }: Runtime,
  areas: Areas,
  identity: Identity,
  browsers: Browsers
): Rule => {
  const users = `${areas.admin}/users/`;

  const passwordChange = (ctx: Context) => {
    const body = (ctx.request as unknown as { body?: { password?: unknown } }).body;
    return ctx.method === 'PUT' && pathOf(ctx).startsWith(users) && Boolean(body?.password)
      ? pathOf(ctx).slice(users.length)
      : undefined;
  };

  return {
    name: 'adminBrowser',
    async after(ctx, error) {
      // Set by Strapi once it has checked the session. A token alone proves less.
      const user = ctx.state.user as { id?: string | number } | undefined;
      if (!browsers.usable || !succeeded(ctx, error) || user?.id === undefined) return;
      const admin = await identity.resolveAdmin(ctx);
      if (!admin || admin.id !== String(user.id)) return;

      const changed = passwordChange(ctx);
      if (changed) {
        const userId = changed === 'me' ? admin.id : changed;
        const wasKnown = browsers.isKnown(ctx, userId);
        await state.update(userId, { epoch: state.get(userId).epoch + 1 });
        if (userId === admin.id && wasKnown) browsers.remember(ctx, userId);
        return;
      }

      const { attackAt, suspiciousAt, containedAt } = state.get(admin.id);
      const isTrusted =
        !containedAt && !isRecent(attackAt, now()) && !isRecent(suspiciousAt, now());
      const isFirstWeek = now() - Number(state.meta.get('installedAt')) < WEEK;
      if (isTrusted && isFirstWeek && !browsers.isKnown(ctx, admin.id))
        browsers.remember(ctx, admin.id);
    },
  };
};
