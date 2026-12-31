import type { Context } from 'koa';

/** The path as Strapi's router sees it: any case, any number of slashes. */
export const normalizePath = (rawPath: string): string => {
  let path = rawPath;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    // Not valid encoding. The router matches the raw path too, so compare that.
  }
  return path
    .toLowerCase()
    .replace(/\/{2,}/g, '/')
    .replace(/(.)\/$/, '$1');
};

/** `GET /api/articles`, or `GET /api/articles/*` for everything under it. */
export const matchesRoute = (routes: string[], method: string, path: string): boolean =>
  routes.some((route) => {
    const [routeMethod, routePath] = route.split(' ');
    if (routeMethod !== method) return false;
    const wanted = normalizePath(routePath);
    return wanted.endsWith('/*') ? path.startsWith(wanted.slice(0, -1)) : path === wanted;
  });

const PATH = Symbol('shield.path');

/** The request's normalized path, worked out once per request. */
export const pathOf = (ctx: Context): string => {
  const state = ctx.state as Record<symbol, string | undefined>;
  return (state[PATH] ??= normalizePath(ctx.path));
};

const SITE_PATH = Symbol('shield.site-path');

/**
 * The path as the End Users plugin sees it. It reads the address like a browser does, with `..`
 * resolved and a backslash as a slash.
 */
export const sitePathOf = (ctx: Context): string => {
  const state = ctx.state as Record<symbol, string | undefined>;
  if (state[SITE_PATH] === undefined) {
    const address = `http://localhost${ctx.url ?? ctx.path}`;
    state[SITE_PATH] = URL.canParse(address)
      ? normalizePath(new URL(address).pathname)
      : pathOf(ctx);
  }
  return state[SITE_PATH];
};

export const isUnder = (path: string, prefix: string): boolean =>
  prefix === '/' || path === prefix || path.startsWith(`${prefix}/`);
