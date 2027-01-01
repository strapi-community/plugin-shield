import { createRequire } from 'node:module';
import { dirname } from 'node:path';

import { createGraphqlReader } from '../src/core/graphql';
import { loadGraphqlTools } from '../src/core/graphql-tools';

const plugin = dirname(
  createRequire(import.meta.url).resolve('@strapi/plugin-graphql/package.json')
);
const strapi = (pathToPlugin?: string) => {
  const error = vi.fn();
  const enabled = pathToPlugin === undefined ? {} : { graphql: { pathToPlugin } };
  return { app: { config: { get: () => enabled }, log: { error } } as never, error };
};

test('uses the very modules the GraphQL plugin uses', () => {
  const fromPlugin = createRequire(`${plugin}/package.json`);
  const tools = loadGraphqlTools(strapi(plugin).app);
  expect(tools?.parse).toBe(fromPlugin('graphql').parse);
  expect(tools?.bodyParser).toBe(fromPlugin('koa-bodyparser'));
});

test('does nothing in a project without GraphQL', () => {
  const { app, error } = strapi();
  expect(loadGraphqlTools(app)).toBeNull();
  expect(error).not.toHaveBeenCalled();
});

test('says so when it cannot load them, and reports requests as not understood', async () => {
  const { app, error } = strapi('not/an/absolute/path');
  expect(loadGraphqlTools(app)).toBeNull();
  expect(error).toHaveBeenCalledTimes(1);
  const read = createGraphqlReader(null, []);
  expect(await read({ method: 'POST', state: {} } as never)).toEqual({
    operations: [],
    unreadable: 'unknown',
  });
});
