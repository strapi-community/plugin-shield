import { randomBytes } from 'node:crypto';

import type { Context } from 'koa';

import type { Browsers } from '../core/browser';
import { neverRan, type GraphqlReader } from '../core/graphql';
import { findPath } from '../core/paths';
import { Refusal, strapiError, succeeded, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import { createSiteAuth } from '../core/site-auth';
import type { Runtime } from '../runtime';
import { findAdminId } from './login-guessing';

const HOUR = 60 * 60_000;
const TEN_MINUTES = 10 * 60_000;
const SLOTS = Symbol('shield.reset-slots');

/**
 * Password resets. A stranger who asks for one over and over fills someone's inbox, and gives
 * themselves a fresh token to go after each time. Past the limit no more mail is sent, and the
 * answer stays the same.
 */
export const resetAbuse = (
  runtime: Runtime,
  areas: Areas,
  browsers: Browsers,
  graphqlOf: GraphqlReader
): Rule => {
  const { strapi, config, counters, state, dispatcher, now } = runtime;
  const rule = config.rules.resetAbuse;
  const blocks = config.mode === 'protect' && rule.action === 'block';
  const site = createSiteAuth(areas);

  const asks: Record<string, 'admin' | 'site'> = {
    [`${areas.admin}/forgot-password`]: 'admin',
    ...Object.fromEntries(
      [...site.resetRequests, ...site.mailRequests].map((path) => [path, 'site' as const])
    ),
  };
  const uses = new Set([
    `${areas.admin}/reset-password`,
    `${areas.admin}/register`,
    ...site.resets,
  ]);

  const slotOf = (kind: 'admin' | 'site', email: string) => `reset-sent:${kind}:${email}`;

  /** Counts a request. True when no mail should go out for it. */
  const countRequest = async (
    ctx: Context,
    kind: 'admin' | 'site',
    email: string,
    { times = 1, stops = blocks } = {}
  ) => {
    const userId = kind === 'admin' ? await findAdminId(strapi, email) : undefined;
    if (userId !== undefined && browsers.isKnown(ctx, userId)) return false;
    if (counters.hit(`reset:${kind}:${email}`, HOUR, times) <= rule.threshold) return false;

    if (userId !== undefined) await state.update(userId, { attackAt: now() });
    dispatcher.report({
      rule: 'resetAbuse',
      level: 'warning',
      outcome: stops ? 'blocked' : 'none',
      account: { kind, id: userId, email },
      ...describe(ctx),
      message: `Password resets or login emails for this account are being requested over and over.${stops ? ' At most one email goes out every 10 minutes.' : ''}`,
      nextStep: 'Nothing to do if the account is safe. Its owner can use the newest email.',
    });
    // The owner may be on a new device, so a stranger must not be able to cut them off: one
    // mail still goes out every 10 minutes, to the owner's address whoever asked for it.
    return stops && (times > 1 || counters.get(slotOf(kind, email), TEN_MINUTES) > 0);
  };

  /** Takes the place of the mail that is about to go out. Given back when none does. */
  const take = (ctx: Context, kind: 'admin' | 'site', emails: string[]) => {
    const slots = emails.map((email) => slotOf(kind, email));
    for (const slot of slots) counters.hit(slot, TEN_MINUTES);
    (ctx.state as Record<symbol, string[]>)[SLOTS] = slots;
  };

  return {
    name: 'resetAbuse',

    async before(ctx) {
      const path = ctx.method === 'POST' ? findPath(ctx, (name) => name in asks) : undefined;
      if (path) {
        const kind = asks[path];
        const body = (ctx.request as unknown as { body?: Record<string, unknown> }).body;
        if (typeof body?.email !== 'string') return;
        // Strapi gives the same answer for an address it does not know, and sends nothing.
        const email = body.email.toLowerCase();
        const stops = blocks && !site.codeRequests.has(path);
        if (await countRequest(ctx, kind, email, { stops })) {
          // Login mail also goes to addresses without an account, so there it has to be refused.
          if (site.mailRequests.includes(path))
            throw strapiError('RateLimitError', 'Too many requests, please try again later.');
          body.email = `${randomBytes(12).toString('hex')}@example.invalid`;
        } else take(ctx, kind, [email]);
        return;
      }

      if (!areas.isGraphql(ctx)) return;
      const emails = new Map<string, number>();
      for (const { type, runs, rootFields } of (await graphqlOf(ctx))?.operations ?? []) {
        for (const { name, args } of runs && type === 'mutation' ? rootFields : []) {
          if (name !== 'forgotPassword' || typeof args.email !== 'string') continue;
          const email = args.email.toLowerCase();
          emails.set(email, (emails.get(email) ?? 0) + 1);
        }
      }
      let isStopped = false;
      for (const [email, times] of emails) {
        isStopped = (await countRequest(ctx, 'site', email, { times })) || isStopped;
      }
      // The address can sit anywhere in the document, so it is refused as a whole, with the
      // error of Strapi's own limit.
      if (isStopped)
        throw strapiError('RateLimitError', 'Too many requests, please try again later.');
      if (emails.size > 0) take(ctx, 'site', [...emails.keys()]);
    },

    after(ctx, error) {
      const slots = (ctx.state as Record<symbol, string[] | undefined>)[SLOTS];
      // GraphQL answers a failure with status 200.
      if (slots && (!succeeded(ctx, error) || (areas.isGraphql(ctx) && neverRan(ctx)))) {
        for (const slot of slots) counters.hit(slot, TEN_MINUTES, -1);
      }
      const path = findPath(ctx, (name) => uses.has(name));
      if (ctx.method !== 'POST' || !path || succeeded(ctx, error)) return;
      if (counters.hit(`reset-token:${path}`, TEN_MINUTES) < rule.threshold) return;
      dispatcher.report({
        rule: 'resetAbuse',
        level: 'warning',
        outcome: 'none',
        ...describe(ctx),
        message:
          'Several reset or invitation links were used that are not valid. Strapi refused them.',
        nextStep:
          'Look in your logs for who is trying. One person with an old link is not a problem.',
      });
    },
  };
};
