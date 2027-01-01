import type { Context } from 'koa';

import type { Runtime } from '../runtime';

const EMAIL_TTL = 30_000;

export interface Admin {
  id: string;
  email: string;
  /** When the session's token was issued. */
  issuedAt: number;
}

interface Payload {
  userId?: string | number;
  /** The user's id, on versions without admin sessions. */
  id?: string | number;
  iat: number;
}
type Checked = { isValid: boolean; payload?: Payload | null };

export const bearerOf = (ctx: Context) => /^bearer\s+(\S+)$/i.exec(ctx.get('authorization'))?.[1];

/**
 * Finds the admin behind a request before Strapi has authenticated it. A valid token is not
 * enough to let anyone in: Strapi still checks the session and the account.
 */
export const createIdentity = ({ strapi, now }: Pick<Runtime, 'strapi' | 'now'>) => {
  const emails = new Map<string, { email: string; until: number }>();

  const check = (token: string): Checked => {
    // Admin sessions arrived in 5.24. Before, a plain token carried the user's id.
    if (strapi.sessionManager)
      return strapi.sessionManager('admin').validateAccessToken(token) as Checked;
    return strapi.service('admin::token').decodeJwtToken(token);
  };

  const emailOf = async (id: string) => {
    const cached = emails.get(id);
    if (cached && cached.until > now()) return cached.email;
    const user = await strapi.db.query('admin::user').findOne({ select: ['email'], where: { id } });
    const email = String(user?.email ?? '').toLowerCase();
    emails.set(id, { email, until: now() + EMAIL_TTL });
    return email;
  };

  /** What a token of the admin panel says about its owner, if it is a valid one. */
  const readToken = (token: unknown): Pick<Admin, 'id' | 'issuedAt'> | null => {
    if (typeof token !== 'string' || token === '') return null;
    const { isValid, payload } = check(token);
    const id = payload?.userId ?? payload?.id;
    if (!isValid || !payload || id === undefined) return null;
    return { id: String(id), issuedAt: payload.iat * 1000 };
  };

  return {
    readToken,
    async resolveAdmin(ctx: Context): Promise<Admin | null> {
      const owner = readToken(bearerOf(ctx));
      return owner && { ...owner, email: await emailOf(owner.id) };
    },
  };
};
export type Identity = ReturnType<typeof createIdentity>;
