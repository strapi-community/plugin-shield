import { randomBytes } from 'node:crypto';

import type { Context } from 'koa';

import type { Browsers } from '../core/browser';
import { hasGraphqlErrors, type GraphqlReader } from '../core/graphql';
import { notesOf } from '../core/notes';
import { findPath, pathOf } from '../core/paths';
import { succeeded, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import { createSiteAuth } from '../core/site-auth';
import { isRecent } from '../core/state';
import { usesRelease } from '../release';
import type { Runtime } from '../runtime';

const QUIET = 10 * 60_000;
const LOGIN = Symbol('shield.login');

interface AdminLogin {
  /** Counted as a guess until the outcome is known. */
  isPending?: boolean;
  userId?: string;
  email?: string;
  isKnown: boolean;
}

/**
 * A login field as Strapi's login reads it: from the body, and from the address when the body
 * has none. Checking the body alone would leave the second way in unguarded.
 */
export const credential = (ctx: Context, name: 'email' | 'password') => {
  const read = (from: unknown) => {
    const value = (from as Record<string, unknown> | undefined)?.[name];
    return value === undefined || typeof value === 'object' ? undefined : value;
  };
  const value = read(bodyOf(ctx)) || read(ctx.query);
  return value ? String(value) : undefined;
};

const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);
const bodyOf = (ctx: Context) =>
  (ctx.request as unknown as { body?: Record<string, unknown> }).body;

/**
 * Who a login is about. A form can name more than one, and whoever reads it takes the first or
 * the last.
 */
export const loginNames = (value: unknown): string[] => {
  const names = [value].flat();
  const ends = names.length > 10 ? [...names.slice(0, 5), ...names.slice(-5)] : names;
  return [...new Set(ends.map(textOf))].filter((name) => name !== undefined);
};

/** The id of the admin account with this email, if there is one. */
export const findAdminId = async (strapi: Runtime['strapi'], email: string | undefined) => {
  if (!email) return undefined;
  const user = await strapi.db
    .query('admin::user')
    .findOne({ select: ['id'], where: { email: { $eqi: email } } });
  return user ? String(user.id) : undefined;
};

/** Strapi's own cookies for a new admin session, on versions with sessions and before. */
const setsAdminSession = (ctx: Context) => {
  const header = ctx.response.get('set-cookie') as string | string[];
  return [header].flat().some((cookie) => /^(strapi_admin_refresh|jwtToken)=./.test(cookie));
};

export const loginGuessing = (
  runtime: Runtime,
  areas: Areas,
  browsers: Browsers,
  graphqlOf: GraphqlReader
): Rule => {
  const { strapi, config, counters, state, dispatcher, now } = runtime;
  const { passwordGuessing, siteLoginGuessing } = config.rules;
  const blocks =
    config.mode === 'protect' && passwordGuessing.action === 'block' && browsers.usable;

  /** Whether the next sensitive step from there cuts the account off. */
  const blocksNext =
    config.mode === 'protect' &&
    config.rules.accountTakeover.action === 'contain' &&
    browsers.usable;

  const site = createSiteAuth(areas);
  const paths = {
    adminLogin: `${areas.admin}/login`,
    adminReset: `${areas.admin}/reset-password`,
    adminRegister: [`${areas.admin}/register`, `${areas.admin}/register-admin`],
    adminSso: `${areas.admin}/connect/`,
    secondFactor: [`${areas.admin}/login/mfa`, `${areas.admin}/login/mfa/webauthn`],
  };
  /** Logins from new browsers that Strapi is still checking, per account. */
  const pending = new Map<string, number>();
  const addPending = (userId: string, change: 1 | -1) => {
    const left = (pending.get(userId) ?? 0) + change;
    if (left > 0) pending.set(userId, left);
    else pending.delete(userId);
  };
  const isPost = (ctx: Context, path: string) => ctx.method === 'POST' && pathOf(ctx) === path;

  const isSecondFactor = (ctx: Context) => paths.secondFactor.some((path) => isPost(ctx, path));

  const reportGuessing = (ctx: Context, { userId, email }: AdminLogin) =>
    dispatcher.report({
      rule: 'passwordGuessing',
      level: 'warning',
      outcome: blocks ? 'blocked' : 'none',
      account: { kind: 'admin', id: userId, email },
      ...describe(ctx),
      message: blocks
        ? 'Logins to this account from new browsers are refused, even with the right password, until there has been no attempt for 10 minutes. Browsers it was used in before still work.'
        : 'Many logins to this account failed. They are not being refused.',
      nextStep:
        'If this is you on a new device, wait 10 minutes before trying again: each attempt starts the wait over. Otherwise make sure the password is strong and not used elsewhere.',
    });

  /** Failed logins that are only reported: refusing them would let a stranger lock people out. */
  const countFailure = (ctx: Context, kind: 'admin' | 'site', identifier: string) => {
    const { threshold } = siteLoginGuessing;
    const name = identifier.toLowerCase();
    const report = (rest: { account?: { kind: 'site'; email: string }; message: string }) =>
      dispatcher.report({
        rule: 'siteLoginGuessing',
        level: 'warning',
        outcome: 'none',
        ...describe(ctx),
        ...rest,
        nextStep:
          'Consider a rate limit in front of Strapi, and tell the people affected to choose a new password.',
      });

    if (kind === 'site' && counters.hit(`site-login:${name}`, QUIET) >= threshold) {
      report({
        account: { kind: 'site', email: name },
        message: 'Many logins to this site account failed.',
      });
    }
    if (counters.distinct(`login-address:${ctx.request.ip}`, name, QUIET) >= threshold) {
      report({ message: 'One address failed to log in to many different accounts.' });
    }
  };

  const onAdminLogin = async (
    ctx: Context,
    { id: userId, email }: { id: string; email?: string }
  ) => {
    if (browsers.isKnown(ctx, userId)) return;
    const account = { kind: 'admin' as const, id: userId, email };

    dispatcher.report({
      rule: 'newLocation',
      level: 'info',
      outcome: 'none',
      account,
      ...describe(ctx),
      message: 'This admin logged in from a browser that was not used for the account before.',
      nextStep: 'Nothing to do if this was them.',
    });

    // Someone who only guessed or stole the password does not have the second factor.
    if (isSecondFactor(ctx) || !isRecent(state.get(userId).attackAt, now())) {
      if (browsers.usable) browsers.remember(ctx, userId);
      return;
    }

    await state.update(userId, { suspiciousAt: now() });
    dispatcher.report({
      rule: 'accountTakeover',
      level: 'urgent',
      outcome: 'none',
      account,
      ...describe(ctx),
      message:
        'This account was under attack in the last 24 hours, and someone has now logged in to it from a new browser.',
      nextStep: blocksNext
        ? 'Ask this admin at once whether it was them. If not, deactivate the account and change its password. If it was, they can go on writing content, but should not touch tokens, webhooks, admins or roles there within the next 24 hours: that would cut the account off. A browser they used before is fine.'
        : 'Ask this admin at once whether it was them. If not, deactivate the account and change its password.',
    });
  };

  /** Tells which admin has just been let in, whichever way they came. */
  const letIn = async (
    ctx: Context,
    login?: AdminLogin
  ): Promise<{ id: string; email?: string } | undefined> => {
    const { data } = (ctx.body ?? {}) as {
      data?: { mfaRequired?: boolean; user?: { id?: unknown; email?: string } };
    };
    // The password was right, and Strapi now asks for the second factor. Nobody is in yet.
    if (data?.mfaRequired) return undefined;
    if (login?.userId) return { id: login.userId, email: login.email };
    if (isPost(ctx, paths.adminReset) || isSecondFactor(ctx)) {
      const user = data?.user;
      return user?.id === undefined ? undefined : { id: String(user.id), email: user.email };
    }
    if (login || (pathOf(ctx).startsWith(paths.adminSso) && setsAdminSession(ctx))) {
      const user = ctx.state.user as { id?: unknown; email?: string } | undefined;
      return user?.id === undefined ? undefined : { id: String(user.id), email: user.email };
    }
    return undefined;
  };

  return {
    name: 'loginGuessing',

    async before(ctx) {
      if (!isPost(ctx, paths.adminLogin)) return;
      const email = credential(ctx, 'email');
      const userId = await findAdminId(strapi, email);
      const login: AdminLogin = {
        userId,
        email,
        isKnown: userId !== undefined && browsers.isKnown(ctx, userId),
      };
      (ctx.state as Record<symbol, AdminLogin>)[LOGIN] = login;

      if (userId === undefined || login.isKnown) return;

      // Counted before Strapi checks it. Otherwise, any number of guesses sent at the same
      // moment would all get through before the first of them had failed.
      const tries = state.failures(userId) + (pending.get(userId) ?? 0);
      login.isPending = true;
      addPending(userId, 1);

      const isBlocked =
        (state.get(userId).guessingUntil ?? 0) > now() || tries >= passwordGuessing.threshold;
      if (!blocks || !isBlocked || !credential(ctx, 'password')) return;
      // Strapi refuses a wrong password better than we could: the same words, the same time
      // spent, the same rate limit. So this gives it one.
      const body = bodyOf(ctx);
      (ctx.request as unknown as { body: unknown }).body = {
        ...(typeof body === 'object' ? body : {}),
        email,
        password: randomBytes(16).toString('hex'),
      };
    },

    async after(ctx, error) {
      const isRegistration = paths.adminRegister.some((path) => isPost(ctx, path));
      if (isRegistration && succeeded(ctx, error)) {
        // Whoever sets the first password of an account owns it, and so does their browser.
        const user = (ctx.body as { data?: { user?: { id?: unknown } } })?.data?.user;
        if (user?.id !== undefined && browsers.usable) browsers.remember(ctx, String(user.id));
        return;
      }

      const login = (ctx.state as Record<symbol, AdminLogin | undefined>)[LOGIN];
      const ok = succeeded(ctx, error);
      if (login?.isPending && login.userId !== undefined) addPending(login.userId, -1);

      if (ok) {
        const admin = await letIn(ctx, login);
        if (admin) {
          const wasKnown = browsers.isKnown(ctx, admin.id);
          // With a second factor, a reset is only carried out once that was given.
          const isReset = isPost(ctx, paths.adminReset) || notesOf(ctx).passwords.has(admin.id);
          const isRestored = isPost(ctx, paths.adminReset) && usesRelease(runtime, ctx);
          // A new password forgets every browser the old one was used in.
          if (isReset) await state.update(admin.id, { epoch: state.get(admin.id).epoch + 1 });
          if (isRestored || (isReset && wasKnown)) {
            if (browsers.usable) browsers.remember(ctx, admin.id);
          } else await onAdminLogin(ctx, admin);
        }
      } else if (login?.email) {
        countFailure(ctx, 'admin', login.email);
        if (login.userId !== undefined && !login.isKnown) {
          const failures = state.addFailure(login.userId);
          const isBlocked = (state.get(login.userId).guessingUntil ?? 0) > now();
          if (failures >= passwordGuessing.threshold || isBlocked) {
            await state.update(login.userId, { attackAt: now(), guessingUntil: now() + QUIET });
            reportGuessing(ctx, login);
          }
        }
      }

      const siteField =
        ctx.method === 'POST'
          ? site.logins.get(findPath(ctx, (path) => site.logins.has(path)) ?? '')
          : undefined;
      if (siteField && !ok) {
        for (const name of loginNames(bodyOf(ctx)?.[siteField])) countFailure(ctx, 'site', name);
      }

      if (areas.isGraphql(ctx)) {
        // GraphQL answers a failed login with status 200 and a list of errors.
        const failed = !ok || hasGraphqlErrors(ctx);
        if (!failed) return;
        for (const { type, rootFields } of (await graphqlOf(ctx))?.operations ?? []) {
          if (type !== 'mutation') continue;
          for (const { name, args } of rootFields) {
            const identifier =
              name === 'login' &&
              textOf((args.input as Record<string, unknown> | undefined)?.identifier);
            if (identifier) countFailure(ctx, 'site', identifier);
          }
        }
      }
    },
  };
};
