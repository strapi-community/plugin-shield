import type { GraphqlReader } from '../core/graphql';
import { matchesRoute, pathOf } from '../core/paths';
import { Answer, Refusal, strapiError, type Rule } from '../core/pipeline';
import { describe, type Areas } from '../core/request';
import type { Runtime } from '../runtime';
import { findSecretField, type SecretField } from './secret-field';

/** What a GraphQL server says about a hash it does not know. */
const NOT_FOUND = {
  errors: [
    { message: 'PersistedQueryNotFound', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } },
  ],
};

/** The error Strapi itself gives for a field that a query may not use. */
const invalidKey = ({ key, param }: SecretField) =>
  strapiError('ValidationError', `Invalid key ${key}`, {
    key,
    path: key,
    source: 'query',
    param,
  });

/**
 * Refuses queries that filter, sort or select on password and token fields. Answered over and
 * over, such a query gives the value away one character at a time, even though the response
 * never contains it.
 */
export const secretProbing = (
  { config, dispatcher }: Runtime,
  areas: Areas,
  graphqlOf: GraphqlReader,
  secretFields: string[]
): Rule => {
  const rule = config.rules.secretProbing;
  const blocks = config.mode === 'protect' && rule.action === 'block';

  return {
    name: 'secretProbing',
    async before(ctx) {
      const isGraphql = areas.isGraphql(ctx);
      if (!isGraphql && (!areas.isRest(ctx) || ctx.querystring === '')) return;
      if (matchesRoute(rule.ignoreRoutes, ctx.method, pathOf(ctx))) return;
      const request = isGraphql ? await graphqlOf(ctx) : null;
      const found = isGraphql
        ? request?.operations.find(({ secret }) => secret)?.secret
        : findSecretField(ctx.query, secretFields);

      // Clients answer this by sending the text, which can then be checked.
      if (!found && request?.unreadable === 'hash' && blocks) throw new Answer(NOT_FOUND);

      if (!found && request?.unreadable === 'unchecked') {
        dispatcher.report({
          rule: 'secretProbing',
          level: 'warning',
          outcome: blocks ? 'blocked' : 'none',
          ...describe(ctx),
          message: `A GraphQL request was too large or complex to check for password and token fields. It was ${blocks ? 'refused' : 'not refused'}.`,
          nextStep:
            'If your own site sends requests this large, split them, or add the route to rules.secretProbing.ignoreRoutes.',
        });
        if (blocks) throw strapiError('ValidationError', 'Invalid query');
      }
      if (!found) return;

      dispatcher.report({
        rule: 'secretProbing',
        level: 'warning',
        outcome: blocks ? 'blocked' : 'none',
        field: found.field,
        ...describe(ctx),
        message: blocks
          ? 'A request that tried to filter, sort or select on this field was refused.'
          : 'A request tried to filter, sort or select on this field. It was not refused.',
        nextStep:
          'Check that Strapi and its plugins are up to date, and look in your logs for earlier requests like it that were answered.',
      });

      if (blocks) throw invalidKey(found);
    },
  };
};
