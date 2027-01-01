import type { Context, Next } from 'koa';

import type { GraphqlReader } from './core/graphql';
import { bearerOf, createIdentity, type Admin } from './core/identity';
import { isUnder, matchesRoute, pathOf } from './core/paths';
import { Refusal, forbidden, type Rule } from './core/pipeline';
import { createAreas, type Areas } from './core/request';
import { createSiteAuth } from './core/site-auth';
import { credential } from './rules/login-guessing';
import { getRuntime, type Runtime } from './runtime';
import type { ShieldConfig } from './types';

/** `body`: it depends on what was sent, which is not read yet. */
type Decision = 'allow' | 'refuse' | 'body';

const READS = ['GET', 'HEAD', 'OPTIONS'];
/**
 * Letters, digits, dots, slashes and the like never need encoding, so an address that encodes
 * them is trying to look like another one. Everything else in one is normal.
 */
const HIDDEN = /%(?:0|1|2[def]|3[0-9]|4[1-9a-f]|5[0-9acf]|6[1-9a-f]|7[0-9aef])/i;

const isValid = (path: string) => {
  try {
    decodeURIComponent(path);
    return !HIDDEN.test(path);
  } catch {
    return false;
  }
};

export const createLockdown = ({
  config,
  areas,
  resolveAdmin,
  startedAt,
}: {
  config: ShieldConfig['lockdown'];
  areas: Pick<Areas, 'admin' | 'rest' | 'isGraphql'>;
  resolveAdmin(ctx: Context): Promise<Admin | null>;
  startedAt(): number;
}) => {
  const { admin } = areas;
  const site = createSiteAuth(areas);

  /** Refused for everyone. A listed admin who needs these can end the lockdown. */
  const closed = [
    `${admin}/transfer/runner`,
    `${admin}/register`,
    `${admin}/register-admin`,
    '/mcp',
  ];
  // The second factor is asked for after a password login, where the email was checked.
  const secondFactor = ['mfa', 'mfa/webauthn/options', 'mfa/webauthn'].map(
    (name) => `${admin}/login/${name}`
  );
  const openWrites = [
    ...site.sessions,
    ...secondFactor,
    `${admin}/logout`,
    `${admin}/access-token`,
  ];
  const bodyWrites = ['login', 'forgot-password', 'reset-password'].map(
    (name) => `${admin}/${name}`
  );

  const isListed = (email: string | undefined) =>
    email !== undefined && config.admins.includes(email.trim().toLowerCase());

  return {
    isListed,

    async decide(ctx: Context): Promise<Decision> {
      if (!isValid(ctx.path)) return 'refuse';
      const path = pathOf(ctx);
      const { method } = ctx;
      const isRead = READS.includes(method);

      if (matchesRoute(config.allowRoutes, method, path)) return 'allow';
      if (closed.some((prefix) => isUnder(path, prefix))) return 'refuse';
      if (method === 'POST' && path === `${admin}/users`) return 'refuse';
      if (method === 'OPTIONS') return 'allow';
      if (areas.isGraphql(ctx)) return 'body';

      if (bearerOf(ctx) !== undefined) {
        const session = await resolveAdmin(ctx);
        if (session) {
          // Tokens carry whole seconds, so one from the very second it started counts as old.
          const isNew = session.issuedAt >= startedAt();
          return isNew && isListed(session.email) ? 'allow' : 'refuse';
        }
        // An API token or a site user. Those have no business outside of the content API.
        if (!isUnder(path, areas.rest) || isUnder(path, admin)) return 'refuse';
      }

      if (isRead) {
        const acts =
          !site.plainReads.has(path) && site.actingReads.some((prefix) => isUnder(path, prefix));
        return acts ? 'refuse' : 'allow';
      }
      if (method === 'POST' && bodyWrites.includes(path)) return 'body';
      return method === 'POST' && openWrites.includes(path) ? 'allow' : 'refuse';
    },
  };
};

/**
 * Runs before everything else, so that a refused upload is never read. It only exists while
 * lockdown is on. Whatever goes wrong here, the answer is no.
 */
export const lockdownGate = (config: ShieldConfig['lockdown']) => {
  let lockdown: ReturnType<typeof createLockdown> | undefined;
  let owner: Runtime | undefined;

  return async (ctx: Context, next: Next) => {
    let decision: Decision = 'refuse';
    try {
      const runtime = getRuntime();
      if (runtime) {
        if (!lockdown || owner !== runtime) {
          owner = runtime;
          lockdown = createLockdown({
            config,
            areas: createAreas(runtime),
            resolveAdmin: createIdentity(runtime).resolveAdmin,
            startedAt: () => lockdownStart(runtime),
          });
        }
        decision = await lockdown.decide(ctx);
      }
    } catch {
      decision = 'refuse';
    }
    if (decision !== 'refuse') return next();

    // Nothing of Strapi has run yet, so this cannot be left to its error handling.
    ctx.status = 403;
    ctx.body = {
      data: null,
      error: { status: 403, name: 'ForbiddenError', message: 'Forbidden', details: {} },
    };
    // Strapi's own logger runs later, so it never sees this one.
    getRuntime()?.strapi.log.http(`${ctx.method} ${ctx.path} (0 ms) 403`);
  };
};

/** The part of lockdown that needs the body. First of the rules. */
export const lockdownRule = (
  { strapi, config }: Runtime,
  areas: Areas,
  graphqlOf: GraphqlReader
): Rule => {
  const isListed = (email: string | undefined) =>
    email !== undefined && config.lockdown.admins.includes(email.trim().toLowerCase());
  const { admin } = areas;

  const isAllowed = async (ctx: Context): Promise<boolean> => {
    const path = pathOf(ctx);
    if (matchesRoute(config.lockdown.allowRoutes, ctx.method, path)) return true;

    if (areas.isGraphql(ctx) && ctx.method !== 'OPTIONS') {
      const request = await graphqlOf(ctx);
      if (!request) return true;
      if (request.unreadable) return false;
      return request.operations.every(
        ({ type, allRootFields }) =>
          type === 'query' ||
          (type === 'mutation' && allRootFields.every((name) => name === 'login'))
      );
    }

    if (ctx.method !== 'POST') return true;
    if (path === `${admin}/login`) return isListed(credential(ctx, 'email'));
    const body = (ctx.request as unknown as { body?: Record<string, unknown> }).body ?? {};
    if (path === `${admin}/forgot-password`)
      return typeof body.email === 'string' && isListed(body.email);
    if (path === `${admin}/reset-password`) {
      const { resetPasswordToken } = body;
      if (typeof resetPasswordToken !== 'string' || resetPasswordToken === '') return false;
      const user = await strapi.db
        .query('admin::user')
        .findOne({ select: ['email'], where: { resetPasswordToken } });
      return isListed(user?.email);
    }
    return true;
  };

  return {
    name: 'lockdown',
    async before(ctx) {
      let allowed = false;
      try {
        allowed = await isAllowed(ctx);
      } catch (error) {
        // A body that cannot be read has its own answer.
        if (error instanceof Refusal) throw error;
      }
      if (!allowed) throw forbidden();
    },
  };
};

/** When this process first saw the lockdown it is in. */
let seenAt = Infinity;

/** The start of the lockdown. Another server that is not in one may clear the stored time. */
const lockdownStart = ({ state }: Runtime) => {
  const stored = state.meta.get('lockdownStartedAt');
  return typeof stored === 'number' && stored > 0 ? Math.max(stored, seenAt) : seenAt;
};

/** Logs every admin out when a lockdown starts, once, however often Strapi restarts in it. */
export const startLockdown = async ({ strapi, config, state, now }: Runtime) => {
  const startedAt = state.meta.get('lockdownStartedAt');
  if (!config.lockdown.enabled) {
    if (startedAt) await state.meta.set('lockdownStartedAt', null);
    return;
  }
  if (typeof startedAt === 'number') {
    seenAt = startedAt;
    return;
  }
  // Versions without stored sessions have nothing to delete. For them the start time does it.
  if (strapi.contentTypes['admin::session' as never]) {
    await strapi.db.query('admin::session').deleteMany({ where: { origin: 'admin' } });
  }
  seenAt = now();
  await state.meta.set('lockdownStartedAt', seenAt);
};

/**
 * Refuses new admins at the last moment, as a login with an identity provider can create one.
 * Only for requests: the command line stays a way in for whoever controls the server.
 */
export const keepAdminsOut = (strapi: Runtime['strapi']) =>
  strapi.db.lifecycles.subscribe({
    models: ['admin::user'],
    beforeCreate() {
      if (!strapi.requestContext.get()) return;
      const refusal = forbidden();
      throw refusal instanceof Refusal ? refusal.error : new Error('Forbidden');
    },
  });
