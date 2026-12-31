import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Context } from 'koa';

import type { Runtime } from '../runtime';

const COOKIE = 'strapi_admin_browser';
const YEAR = 365 * 24 * 60 * 60_000;
/** Admins one browser can hold. */
const MAX_ENTRIES = 5;

export interface Browsers {
  /** Whether this admin has logged in from this browser before. */
  isKnown(ctx: Context, userId: string): boolean;
  remember(ctx: Context, userId: string): void;
  /**
   * False when the cookie cannot be relied on. Every browser would then look new, so nothing
   * may be refused for being one.
   */
  usable: boolean;
}

const originOf = (url: unknown) => {
  try {
    return new URL(String(url)).origin;
  } catch {
    return undefined;
  }
};

/**
 * Recognises browsers by a signed cookie. An address would be simpler, but it can be forged,
 * changes for real people and is shared by whole offices.
 */
export const createBrowsers = ({ strapi, state }: Pick<Runtime, 'strapi' | 'state'>): Browsers => {
  const secret = strapi.config.get('admin.auth.secret');
  const key = Buffer.from(hkdfSync('sha256', String(secret ?? ''), '', 'shield admin browser', 32));

  const sign = (userId: string, nonce: string) =>
    createHmac('sha256', key)
      .update(JSON.stringify([userId, state.get(userId).epoch, nonce]))
      .digest('base64url');

  const isFor = (entry: string, userId: string) => {
    const [nonce, signature = ''] = entry.split('.');
    const expected = Buffer.from(sign(userId, nonce));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const entriesOf = (ctx: Context) =>
    (ctx.cookies.get(COOKIE) ?? '')
      .slice(0, 1_000)
      .split('~')
      .filter(Boolean)
      .slice(0, MAX_ENTRIES);

  const sameOrigin =
    originOf(strapi.config.get('admin.absoluteUrl')) ===
    originOf(strapi.config.get('server.absoluteUrl'));

  return {
    usable: Boolean(secret) && sameOrigin && strapi.config.get('admin.serveAdminPanel') !== false,

    isKnown: (ctx, userId) => entriesOf(ctx).some((entry) => isFor(entry, userId)),

    remember(ctx, userId) {
      const nonce = randomBytes(9).toString('base64url');
      const others = entriesOf(ctx).filter((entry) => !isFor(entry, userId));
      const value = [...others.slice(-(MAX_ENTRIES - 1)), `${nonce}.${sign(userId, nonce)}`].join(
        '~'
      );
      ctx.cookies.set(COOKIE, value, {
        httpOnly: true,
        sameSite: 'lax',
        secure: ctx.request.secure,
        path: '/',
        maxAge: YEAR,
        signed: false,
        overwrite: true,
      });
    },
  };
};
