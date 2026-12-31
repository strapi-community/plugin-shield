import { createHash } from 'node:crypto';

import type { Context } from 'koa';

import { clearContainment, scramblePassword } from './containment';
import { pathOf } from './core/paths';
import type { Rule } from './core/pipeline';
import type { Areas } from './core/request';
import type { Runtime } from './runtime';

const HOUR = 60 * 60_000;

interface Release {
  /** The setting this was done for, so that it is done once and not at every restart. */
  value: string;
  userId?: string;
  tokenHash?: string;
  until?: number;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const users = (strapi: Runtime['strapi']) => strapi.db.query('admin::user');
const current = ({ state }: Runtime) => state.meta.get('release') as Release | null | undefined;

/** Older versions of Strapi let a reset link live forever, so this ends it. */
const expire = async (runtime: Runtime) => {
  const { userId, tokenHash } = current(runtime) ?? {};
  if (!userId || !tokenHash) return;
  const user = await users(runtime.strapi).findOne({ where: { id: userId } });
  if (!user?.resetPasswordToken || hash(user.resetPasswordToken) !== tokenHash) return;
  await users(runtime.strapi).update({ where: { id: userId }, data: { resetPasswordToken: null } });
};

const expireLater = (runtime: Runtime, until: number) => {
  const { strapi, now } = runtime;
  const run = () =>
    expire(runtime).catch(() =>
      strapi.log.error('shield: could not end the restore link, will try at the next start')
    );
  if (until <= now()) return run();
  setTimeout(run, until - now()).unref?.();
  return Promise.resolve();
};

/**
 * Gives an account back to its owner when nobody can do it in the admin panel. It is asked for
 * with a setting, so only someone who controls the server can use it.
 */
export const release = async (runtime: Runtime) => {
  const { strapi, config, state, now } = runtime;
  const { release: value } = config;
  const done = current(runtime);

  if (!value) {
    if (done) {
      await expire(runtime);
      await state.meta.set('release', null);
    }
    return;
  }
  if (done?.value === value) {
    if (done.until) await expireLater(runtime, done.until);
    return;
  }

  // Anything after a # only makes the value new, to run this again for the same account.
  const email = value.split('#')[0].trim().toLowerCase();
  const user = await users(strapi).findOne({ where: { email: { $eqi: email } } });
  if (!user) {
    strapi.log.warn(
      'shield: SHIELD_RELEASE does not match the email of an admin, so nothing was restored'
    );
    return;
  }

  const userId = String(user.id);
  const token: string = strapi.service('admin::token').createToken();
  const until = now() + HOUR;
  const hasExpiry =
    'resetPasswordTokenExpiresAt' in (strapi.contentTypes['admin::user']?.attributes ?? {});
  await users(strapi).update({
    where: { id: user.id },
    data: {
      isActive: true,
      // An attacker may know the old one.
      password: await scramblePassword(strapi),
      resetPasswordToken: token,
      ...(hasExpiry ? { resetPasswordTokenExpiresAt: new Date(until) } : {}),
    },
  });
  if (strapi.sessionManager) await strapi.sessionManager('admin').invalidateRefreshToken(userId);
  await clearContainment(runtime, userId);
  await state.meta.set('release', {
    value,
    userId,
    tokenHash: hash(token),
    until,
  } satisfies Release);
  await expireLater(runtime, until);

  const url = `${strapi.config.get('admin.absoluteUrl')}/auth/reset-password?code=${token}`;
  strapi.log.warn(
    `shield: the admin account ${user.email} is restored. Set a new password within an hour, in the browser you will use: ${url}`
  );
  // The log is the sure way. Mail is a convenience, and many projects cannot send any.
  Promise.resolve()
    .then(() =>
      strapi
        .plugin('email')
        .service('email')
        .send({
          to: user.email,
          subject: 'Your Strapi admin account is restored',
          text: `Set a new password within an hour, in the browser you will use:\n${url}`,
        })
    )
    .catch(() =>
      strapi.log.warn(
        'shield: the restore link could not be sent by email, use the one in this log'
      )
    );
};

/** Whether a password reset uses the restore link. Its browser is the owner's. */
export const usesRelease = (runtime: Runtime, ctx: Context): boolean => {
  const { tokenHash } = current(runtime) ?? {};
  const token = (ctx.request as unknown as { body?: { resetPasswordToken?: unknown } }).body
    ?.resetPasswordToken;
  return Boolean(tokenHash) && typeof token === 'string' && hash(token) === tokenHash;
};

/** Refuses a restore link that is too old, also on versions where links never expire. */
export const releaseRule = (runtime: Runtime, areas: Areas): Rule => ({
  name: 'release',
  async before(ctx) {
    if (ctx.method !== 'POST' || pathOf(ctx) !== `${areas.admin}/reset-password`) return;
    if (!usesRelease(runtime, ctx) || runtime.now() < (current(runtime)?.until ?? 0)) return;
    // Strapi then answers as for any link that is not valid.
    await expire(runtime);
  },
});
