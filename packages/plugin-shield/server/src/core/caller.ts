import type { Context } from 'koa';

/** Who a request counts for: the token or user behind it, and the address when there is none. */
export const callerOf = (ctx: Context): string => {
  const auth = ctx.state.auth as
    { strategy?: { name?: string }; credentials?: { id?: string | number } | null } | undefined;
  const id = auth?.credentials?.id;
  return id === undefined ? `address:${ctx.request.ip}` : `${auth?.strategy?.name}:${id}`;
};

/** The admin Strapi has let in, if this is an admin request. */
export const signedInAdmin = (
  ctx: Context
): { kind: 'admin'; id: string; email?: string } | undefined => {
  const auth = ctx.state.auth as { strategy?: { name?: string } } | undefined;
  const user = ctx.state.user as { id?: string | number; email?: string } | undefined;
  if (auth?.strategy?.name !== 'admin' || user?.id === undefined) return undefined;
  return { kind: 'admin', id: String(user.id), email: user.email };
};
