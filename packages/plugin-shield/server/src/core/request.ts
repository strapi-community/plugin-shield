import type { Context } from 'koa';

import type { Runtime } from '../runtime';
import { isUnder, pathOf } from './paths';

/** Where Strapi serves its APIs in this project. */
export const createAreas = ({ strapi }: Pick<Runtime, 'strapi'>) => {
  const clean = (path: string) =>
    `/${path}`
      .toLowerCase()
      .replace(/\/+/g, '/')
      .replace(/(.)\/$/, '$1');
  // The panel's address can be changed. The admin API stays where Strapi mounts it.
  const admin = clean(strapi.admin?.routes?.admin?.prefix || '/admin');
  const rest = clean(strapi.config.get('api.rest.prefix', '/api'));
  const graphqlPlugin = strapi.plugin('graphql');
  const graphql = graphqlPlugin ? clean(graphqlPlugin.config('endpoint') as string) : undefined;

  const isAdmin = (ctx: Context) => isUnder(pathOf(ctx), admin);
  const isGraphql = (ctx: Context) => graphql !== undefined && pathOf(ctx) === graphql;

  return {
    admin,
    rest,
    graphql,
    isAdmin,
    isGraphql,
    /** A project can serve its API from the root, where it surrounds the other two. */
    isRest: (ctx: Context) => isUnder(pathOf(ctx), rest) && !isAdmin(ctx) && !isGraphql(ctx),
  };
};
export type Areas = ReturnType<typeof createAreas>;

/** Some reset links carry their token in the path. */
const withoutToken = (path: string) => path.replace(/(\/reset-password\/).+/, '$1…');

/** The parts of an alert that describe the request. Never its query or its body. */
export const describe = (ctx: Context) => ({
  route: `${ctx.method} ${withoutToken(pathOf(ctx))}`,
  address: ctx.request.ip,
});
