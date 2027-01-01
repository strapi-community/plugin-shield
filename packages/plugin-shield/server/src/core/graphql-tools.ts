import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { Core } from '@strapi/types';
import type { parse, valueFromASTUntyped } from 'graphql';
import type bodyParser from 'koa-bodyparser';

export interface GraphqlTools {
  parse: typeof parse;
  valueFromASTUntyped: typeof valueFromASTUntyped;
  bodyParser: typeof bodyParser;
}

/**
 * Loads `graphql` and the body parser from where Strapi's GraphQL plugin finds them. A copy of
 * our own could be another version, and read a request differently from the one that runs it.
 */
export const loadGraphqlTools = (strapi: Core.Strapi): GraphqlTools | null => {
  const plugins = strapi.config.get('enabledPlugins') as
    Record<string, { pathToPlugin?: string } | undefined> | undefined;
  const path = plugins?.graphql?.pathToPlugin;
  if (!path) return null;

  try {
    const load = createRequire(join(path, 'package.json'));
    const graphql = load('graphql');
    const parser = load('koa-bodyparser');
    return {
      parse: graphql.parse,
      valueFromASTUntyped: graphql.valueFromASTUntyped,
      bodyParser: parser.default ?? parser,
    };
  } catch (error) {
    strapi.log.error(
      `shield: GraphQL requests cannot be checked, because the GraphQL plugin's own parser could not be loaded (${(error as Error).message.split('\n')[0]})`
    );
    return null;
  }
};
