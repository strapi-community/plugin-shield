import { randomBytes } from 'node:crypto';

import type { Context } from 'koa';

import type { Browsers } from './core/browser';
import type { Admin, Identity } from './core/identity';
import { isUnder, pathOf } from './core/paths';
import { Refusal, forbidden, strapiError, succeeded, type Rule } from './core/pipeline';
import { describe, type Areas } from './core/request';
import { isRecent } from './core/state';
import { holdsRecords, type RecordCounter } from './rules/reads';
import type { Runtime } from './runtime';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Records read from lists. Far fewer than for an alert: it only counts after a suspicious login. */
const MAX_RECORDS = 200;
const RETRY_EVERY = 10_000;
const MAX_RETRIES = 30;
const MAX_TOKENS = 100;

const bodyOf = (ctx: Context) =>
  (ctx.request as unknown as { body?: Record<string, unknown> }).body ?? {};

/** What an attacker does next with an admin account: stay in, let others in, or copy data. */
export const createSensitiveSteps = ({ admin }: Pick<Areas, 'admin'>, recordsOf: RecordCounter) => {
  const names = [
    'api-tokens',
    'admin-tokens',
    'transfer/tokens',
    'webhooks',
    'users',
    'roles',
    'providers',
    // Two-factor login: turning it off, or setting it up to keep the owner out.
    'mfa',
    'security-settings',
  ];
  // The last two hold the settings of the site's own users: who may do what, and how they log in.
  const areas = [...names.map((name) => `${admin}/${name}`), '/users-permissions', '/end-users'];
  const harmless = [`${admin}/mfa/reauth`, `${admin}/mfa/notices`];
  const tokens = [`${admin}/api-tokens/`, `${admin}/admin-tokens/`];

  return (ctx: Context, adminId: string): boolean => {
    const path = pathOf(ctx);
    if (ctx.method === 'GET' || ctx.method === 'HEAD') {
      // Strapi can show the key of an existing token to those who open it.
      if (tokens.some((prefix) => path.startsWith(prefix))) return true;
      return holdsRecords({ admin }, ctx) && recordsOf.asked(ctx, adminId) > MAX_RECORDS;
    }
    if (path === `${admin}/users/me`) return Boolean(bodyOf(ctx).email || bodyOf(ctx).password);
    if (harmless.some((area) => isUnder(path, area))) return false;
    return areas.some((area) => isUnder(path, area));
  };
};

interface TokenRef {
  uid: string;
  id: string | number;
  at: number;
}
const tokensKey = (userId: string) => `tokens.${userId}`;

/** Keeps track of the tokens an admin makes, so that containment can switch off the new ones. */
export const rememberToken = async (
  { state, now }: Pick<Runtime, 'state' | 'now'>,
  userId: string,
  uid: string,
  id: string | number
) => {
  const known = ((state.meta.get(tokensKey(userId)) as TokenRef[] | null) ?? []).filter(
    ({ at }) => now() - at < DAY
  );
  await state.meta.set(tokensKey(userId), [...known, { uid, id, at: now() }].slice(-MAX_TOKENS));
};

/** A password nobody knows. The account needs a new one before anyone can log in again. */
export const scramblePassword = (strapi: Runtime['strapi']): Promise<string> =>
  strapi.service('admin::auth').hashPassword(randomBytes(32).toString('hex'));

/**
 * Cuts an account off. Everything here can be undone, except that it needs a new password.
 * Each step stands alone: one that fails must not keep the others from happening.
 */
const contain = async ({ strapi, state, now }: Runtime, userId: string) => {
  // First, and before any waiting: requests that arrive during the rest are refused.
  const marked = state.update(userId, {
    epoch: state.get(userId).epoch + 1,
    containedAt: now(),
    validFrom: now(),
  });

  // Written directly, because Strapi's own service refuses to deactivate the last Super Admin.
  const user = (data: Record<string, unknown>) =>
    strapi.db.query('admin::user').update({ where: { id: userId }, data });
  const recent = ((state.meta.get(tokensKey(userId)) as TokenRef[] | null) ?? []).filter(
    ({ at }) => now() - at < DAY
  );
  const results = await Promise.allSettled([
    marked,
    user({ isActive: false, resetPasswordToken: null }),
    scramblePassword(strapi).then((password) => user({ password })),
    strapi.sessionManager?.('admin').invalidateRefreshToken(userId),
    // Expired instead of deleted, so that a mistake can be put right. An hour ago, so that a
    // server whose clock is behind does not accept them for a while longer.
    ...recent.map(({ uid, id }) =>
      strapi.db
        .query(uid as never)
        .update({ where: { id } as never, data: { expiresAt: now() - HOUR } as never })
    ),
  ]);
  const failed = results.filter(({ status }) => status === 'rejected').length;
  if (failed > 0) throw new Error(`${failed} of ${results.length} steps failed`);
};

/** Keeps trying in the background, for a database that is busy or away for a moment. */
const containLater = (
  runtime: Runtime,
  userId: string,
  onEnd: (isDone: boolean) => void,
  triesLeft = MAX_RETRIES
) => {
  if (triesLeft === 0) return onEnd(false);
  setTimeout(() => {
    // Restored in the meantime: that was someone's decision.
    if (!runtime.state.get(userId).containedAt) return onEnd(true);
    contain(runtime, userId).then(
      () => onEnd(true),
      () => containLater(runtime, userId, onEnd, triesLeft - 1)
    );
  }, RETRY_EVERY).unref?.();
};

export const containment = (
  runtime: Runtime,
  areas: Areas,
  identity: Identity,
  browsers: Browsers,
  recordsOf: RecordCounter
): Rule => {
  const { strapi, config, state, dispatcher, now } = runtime;
  const contains =
    config.mode === 'protect' &&
    config.rules.accountTakeover.action === 'contain' &&
    browsers.usable;
  const isSensitive = createSensitiveSteps(areas, recordsOf);
  const users = `${areas.admin}/users/`;
  /** Accounts that could not be cut off completely. Their next step tries again. */
  const failedAccounts = new Set<string>();
  /** Those that are being tried again in the background. Once each is enough. */
  const retrying = new Set<string>();

  /** An old login must never work again, whatever happened to its session. */
  const isOutdated = ({ id, issuedAt }: { id: string; issuedAt: number }) => {
    const { validFrom } = state.get(id);
    // Tokens carry whole seconds, so one from that very second counts as old.
    return validFrom !== undefined && issuedAt < validFrom;
  };

  const cutOff = async (ctx: Context, admin: Admin) => {
    let isDone = contains;
    if (contains) {
      try {
        await contain(runtime, admin.id);
      } catch (error) {
        isDone = false;
        failedAccounts.add(admin.id);
        if (!retrying.has(admin.id)) {
          retrying.add(admin.id);
          containLater(runtime, admin.id, (hasEnded) => {
            retrying.delete(admin.id);
            if (hasEnded) failedAccounts.delete(admin.id);
          });
        }
        strapi.log.error(
          `shield: could not fully cut off admin ${admin.id} (${(error as Error).message})`
        );
      }
    }

    dispatcher.report({
      rule: 'accountTakeover',
      level: 'urgent',
      outcome: isDone ? 'contained' : 'none',
      account: { kind: 'admin', id: admin.id, email: admin.email },
      ...describe(ctx),
      message: isDone
        ? 'After an attack on this account, someone logged in from a new browser and then tried to do something only an owner should. The request was refused. The account is deactivated, logged out everywhere, and its password and its tokens from the last 24 hours no longer work.'
        : `After an attack on this account, someone logged in from a new browser and then did something only an owner should. ${contains ? 'Cutting the account off failed: do it by hand now.' : 'The account was not cut off.'}`,
      nextStep: isDone
        ? 'If it was not them, look for changes made by this account. To restore it, another Super Admin can activate it and set a new password. If there is none, set SHIELD_RELEASE to its email and restart Strapi.'
        : 'Deactivate this account, change its password and check its tokens, unless you are sure it was them.',
    });
  };

  return {
    name: 'accountTakeover',

    async before(ctx) {
      const admin = await identity.resolveAdmin(ctx);
      // Versions without sessions trade an old token for a new one, and take it from the body.
      const isRenewal = pathOf(ctx) === `${areas.admin}/renew-token`;
      const renewed = isRenewal ? identity.readToken(bodyOf(ctx).token) : null;
      if ([admin, renewed].some((token) => token && isOutdated(token))) {
        // An old login never works again. All it can still do is have the cut-off finished.
        if (admin && state.get(admin.id).containedAt && failedAccounts.delete(admin.id))
          await cutOff(ctx, admin);
        throw strapiError('UnauthorizedError', 'Missing or invalid credentials');
      }
      if (!admin) return;
      if (!isSensitive(ctx, admin.id)) return;
      // The login, or the end of this browser's trust, may have happened on another server a
      // moment ago. These steps are rare enough to look.
      const { suspiciousAt, containedAt } = state.get(admin.id);
      if (!containedAt && !isRecent(suspiciousAt, now())) await state.sync();
      if (browsers.isKnown(ctx, admin.id)) return;

      // Already cut off, or being cut off right now by a request that came just before.
      if (state.get(admin.id).containedAt) {
        if (contains) throw forbidden();
        return;
      }
      if (!isRecent(state.get(admin.id).suspiciousAt, now())) return;

      await cutOff(ctx, admin);
      // Refused even when cutting off failed: the step itself is what does the damage.
      if (contains) throw forbidden();
    },

    async after(ctx, error) {
      const path = pathOf(ctx);
      if (ctx.method !== 'PUT' || !path.startsWith(users) || !succeeded(ctx, error)) return;
      const userId = path.slice(users.length);
      // Another server may have cut the account off a moment ago.
      await state.sync();
      if (!state.get(userId).containedAt) return;
      const user = await strapi.db
        .query('admin::user')
        .findOne({ select: ['isActive'], where: { id: userId } });
      if (!user?.isActive) return;
      // Cutting off may have failed at exactly this. When it does again, the account stays cut off.
      await strapi.sessionManager?.('admin').invalidateRefreshToken(userId);
      failedAccounts.delete(userId);
      await clearContainment(runtime, userId);
    },
  };
};

/** Starts an account over: nothing known, nothing suspected. */
export const clearContainment = ({ state, now }: Pick<Runtime, 'state' | 'now'>, userId: string) =>
  state.update(userId, {
    epoch: state.get(userId).epoch + 1,
    attackAt: undefined,
    guessingUntil: undefined,
    suspiciousAt: undefined,
    containedAt: undefined,
    validFrom: now(),
  });
