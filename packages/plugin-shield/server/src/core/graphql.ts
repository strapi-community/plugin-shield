import { createHash } from 'node:crypto';

import type {
  DocumentNode,
  FieldNode,
  FragmentDefinitionNode,
  OperationDefinitionNode,
  SelectionNode,
  SelectionSetNode,
} from 'graphql';
import type { Context } from 'koa';
import type { Options as BodyParserOptions } from 'koa-bodyparser';

import { createFieldMatcher, findSecretField, type SecretField } from '../rules/secret-field';
import type { GraphqlTools } from './graphql-tools';
import { Refusal } from './pipeline';

const MAX_TOKENS = 10_000;
const MAX_OPERATIONS = 50;
const MAX_BATCH = 10;
const MAX_STEPS = 100_000;

type Dict = Record<string, unknown>;

export interface GraphqlOperation {
  type: 'query' | 'mutation' | 'subscription';
  /** False when the request names another operation of the document. */
  runs: boolean;
  /** The fields of the operation itself, without those that `@skip` or `@include` leave out. */
  rootFields: { name: string; args: Dict }[];
  /** Every one of them, for deciding what may be asked for at all. */
  allRootFields: string[];
  /** The filters of every field, at any level. */
  filters: { field: string; value: unknown }[];
  secret: SecretField | null;
}

type Unreadable = false | 'unknown' | 'unchecked' | 'hash';
const ORDER: Unreadable[] = [false, 'unknown', 'hash', 'unchecked'];

export interface GraphqlRequest {
  operations: GraphqlOperation[];
  /**
   * `unknown`: some of it is not a GraphQL document, or only the hash of one.
   * `unchecked`: it may be valid, but looking through it would take too much work.
   * `hash`: it names a stored document that has not come by here, so nobody checked it.
   */
  unreadable: Unreadable;
}

/** How much one request may make us look at, so that checking it cannot tie up the process. */
interface Budget {
  left: number;
}
class OverBudget extends Error {}
const spend = (budget: Budget, size = 1) => {
  budget.left -= size;
  if (budget.left < 0) throw new OverBudget();
};

/**
 * Strapi leaves the GraphQL body for the GraphQL plugin to parse, so nothing before it can see
 * the operation. This runs the same parser with the same settings and leaves the result where
 * the plugin's own parser looks first, so the body is read once and both see the same thing.
 */
const readBody = async (
  { bodyParser }: GraphqlTools,
  ctx: Context,
  options: BodyParserOptions
): Promise<unknown> => {
  try {
    // A copy, because the parser empties some of the options it is given.
    await bodyParser({ ...options })(ctx, async () => {});
  } catch (error) {
    // Too large or not valid. The body is spent, so this is the answer the parser would give.
    throw new Refusal(error as Error);
  }
  return ctx.request.body;
};

/** The parameters of a GET request, read as Apollo Server reads them. */
const readSearch = (ctx: Context): Dict | null | 'unchecked' => {
  const search = new URLSearchParams(ctx.querystring);
  const names = ['query', 'variables', 'extensions', 'operationName'];
  if (names.slice(0, 3).every((name) => !search.has(name))) return null;
  if (names.some((name) => search.getAll(name).length > 1)) return 'unchecked';
  return Object.fromEntries(
    names.flatMap((name) => (search.has(name) ? [[name, search.get(name)]] : []))
  );
};

/**
 * Clients can send the hash of a document instead of its text once the server has seen it. The
 * variables still change with every request, so the text is needed to know what they do.
 */
export const createDocuments = ({ maxChars = 5_000_000 } = {}) => {
  const texts = new Map<string, string>();
  let chars = 0;
  const remove = (hash: string) => {
    chars -= texts.get(hash)?.length ?? 0;
    texts.delete(hash);
  };
  return {
    get: (hash: string) => texts.get(hash),
    add(hash: string, text: string) {
      if (createHash('sha256').update(text).digest('hex') !== hash) return;
      remove(hash);
      texts.set(hash, text);
      chars += text.length;
      for (const oldest of texts.keys()) {
        if (chars <= maxChars) break;
        remove(oldest);
      }
    },
  };
};
type Documents = ReturnType<typeof createDocuments>;

/** The text of a document, whether it was sent or only named. */
const textOf = (entry: Dict, documents: Documents): string | undefined => {
  let { extensions } = entry;
  // Text in a GET request.
  if (typeof extensions === 'string') extensions = parseVariables(extensions);
  const stored = isDict(extensions) ? extensions.persistedQuery : undefined;
  const hash =
    isDict(stored) && typeof stored.sha256Hash === 'string' ? stored.sha256Hash : undefined;
  if (typeof entry.query === 'string') {
    if (hash) documents.add(hash, entry.query);
    return entry.query;
  }
  return hash && documents.get(hash);
};

const pick = (value: Dict, names: string[]): Dict =>
  Object.fromEntries(Object.entries(value).filter(([name]) => names.includes(name)));

const isDict = (value: unknown): value is Dict => typeof value === 'object' && value !== null;

const parseVariables = (value: unknown): Dict => {
  if (typeof value === 'string') {
    try {
      return parseVariables(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return isDict(value) ? value : {};
};

const readOperation = (
  { valueFromASTUntyped }: GraphqlTools,
  operation: OperationDefinitionNode,
  fragments: Map<string, FragmentDefinitionNode>,
  given: Dict,
  extraFields: string[],
  budget: Budget
): GraphqlOperation => {
  // Without a prototype: a variable may be called `constructor`.
  const variables: Dict = Object.assign(Object.create(null), given);
  for (const { variable, defaultValue } of operation.variableDefinitions ?? []) {
    const name = variable.name.value;
    if (!Object.hasOwn(variables, name) && defaultValue)
      variables[name] = valueFromASTUntyped(defaultValue);
  }

  const match = createFieldMatcher(extraFields);
  const rootFields: GraphqlOperation['rootFields'] = [];
  const allRootFields: string[] = [];

  const isLeftOut = (node: SelectionNode) =>
    (node.directives ?? []).some(({ name, arguments: given }) => {
      const condition = given?.find((argument) => argument.name.value === 'if')?.value;
      const value = condition && valueFromASTUntyped(condition, variables);
      return (
        (name.value === 'skip' && value === true) || (name.value === 'include' && value === false)
      );
    });
  const filters: GraphqlOperation['filters'] = [];
  const visited = new Set<string>();
  let secret: SecretField | null = null;

  const checkField = (field: FieldNode, isRoot: boolean, isSkipped: boolean) => {
    const args: Dict = Object.create(null);
    for (const { name, value } of field.arguments ?? []) {
      args[name.value] = valueFromASTUntyped(value, variables);
    }
    if (args.filters) filters.push({ field: field.name.value, value: args.filters });
    if (isRoot) {
      allRootFields.push(field.name.value);
      if (!isSkipped) rootFields.push({ name: field.name.value, args });
    } else if (match(field.name.value)) {
      const name = match(field.name.value) as string;
      secret ??= { field: name, param: 'fields', key: name };
    }

    // A mutation takes passwords as input: signing in does. Reading with one is never right.
    const searched = operation.operation === 'mutation' ? pick(args, ['filters', 'sort']) : args;
    secret ??= findSecretField(searched, extraFields, (size) => spend(budget, size));
  };

  const queue: { set: SelectionSetNode; isRoot: boolean; isSkipped: boolean }[] = [
    { set: operation.selectionSet, isRoot: true, isSkipped: false },
  ];
  while (queue.length > 0) {
    const { set, isRoot, isSkipped: isSetSkipped } = queue.shift()!;
    for (const node of set.selections) {
      spend(budget);
      const isSkipped = isSetSkipped || isLeftOut(node);
      if (node.kind === 'Field') {
        checkField(node, isRoot, isSkipped);
        if (node.selectionSet) queue.push({ set: node.selectionSet, isRoot: false, isSkipped });
      } else if (node.kind === 'InlineFragment') {
        queue.push({ set: node.selectionSet, isRoot, isSkipped });
      } else {
        // Used at the root and below it, a fragment has to be read as both.
        const id = `${node.name.value}|${isRoot}|${isSkipped}`;
        const fragment = fragments.get(node.name.value);
        if (fragment && !visited.has(id)) {
          visited.add(id);
          queue.push({ set: fragment.selectionSet, isRoot, isSkipped });
        }
      }
    }
  }

  return { type: operation.operation, runs: true, rootFields, allRootFields, filters, secret };
};

const readEntry = (
  tools: GraphqlTools,
  entry: unknown,
  extraFields: string[],
  budget: Budget,
  documents: Documents
): GraphqlRequest => {
  if (!isDict(entry)) return { operations: [], unreadable: 'unknown' };
  const text = textOf(entry, documents);
  if (text === undefined)
    return { operations: [], unreadable: entry.extensions ? 'hash' : 'unknown' };

  let document: DocumentNode;
  try {
    document = tools.parse(text, { maxTokens: MAX_TOKENS, noLocation: true });
  } catch (error) {
    const isLimit =
      error instanceof RangeError || /tokens\. Parsing aborted/.test((error as Error).message);
    return { operations: [], unreadable: isLimit ? 'unchecked' : 'unknown' };
  }

  const fragments = new Map<string, FragmentDefinitionNode>();
  const operations: OperationDefinitionNode[] = [];
  for (const node of document.definitions) {
    if (node.kind === 'FragmentDefinition') fragments.set(node.name.value, node);
    if (node.kind === 'OperationDefinition') operations.push(node);
  }
  const named = operations.filter(({ name }) => name?.value === entry.operationName);
  // Without a match, the server refuses the request. All of them are looked at just in case.
  const running = new Set(operations.length > 1 && named.length > 0 ? named : operations);
  if (operations.length > MAX_OPERATIONS) return { operations: [], unreadable: 'unchecked' };

  try {
    const variables = parseVariables(entry.variables);
    return {
      operations: operations.map((node) => ({
        ...readOperation(tools, node, fragments, variables, extraFields, budget),
        runs: running.has(node),
      })),
      unreadable: false,
    };
  } catch (error) {
    // Over budget, or nested too deep to follow.
    if (error instanceof OverBudget || error instanceof RangeError)
      return { operations: [], unreadable: 'unchecked' };
    throw error;
  }
};

/** What a GraphQL request asks for. Null when there is nothing to read. */
export const readGraphql = async (
  tools: GraphqlTools,
  ctx: Context,
  extraFields: string[],
  options: BodyParserOptions = {},
  documents: Documents = createDocuments()
): Promise<GraphqlRequest | null> => {
  const isGet = ctx.method === 'GET' || ctx.method === 'HEAD';
  const body = isGet ? readSearch(ctx) : await readBody(tools, ctx, options);
  if (isGet && body === null) return null;

  const entries = Array.isArray(body) ? body : [body];
  if (body === 'unchecked' || entries.length > MAX_BATCH)
    return { operations: [], unreadable: 'unchecked' };

  const budget: Budget = { left: MAX_STEPS };
  const request: GraphqlRequest = { operations: [], unreadable: false };
  for (const entry of entries) {
    const { operations, unreadable } = readEntry(tools, entry, extraFields, budget, documents);
    request.operations.push(...operations);
    if (ORDER.indexOf(unreadable) > ORDER.indexOf(request.unreadable))
      request.unreadable = unreadable;
  }
  return request;
};

/** Whether any part of a GraphQL answer failed. */
export const hasGraphqlErrors = (ctx: Context) =>
  /"errors":\s*\[/.test(typeof ctx.body === 'string' ? ctx.body : JSON.stringify(ctx.body ?? ''));

/** Whether a GraphQL request failed before any of it ran. An answer with `data`, even null, did. */
export const neverRan = (ctx: Context) => {
  try {
    const answers = [typeof ctx.body === 'string' ? JSON.parse(ctx.body) : ctx.body].flat();
    return answers.every((answer) => answer?.data === undefined);
  } catch {
    return false;
  }
};

export type GraphqlReader = (ctx: Context) => Promise<GraphqlRequest | null>;

const READ = Symbol('shield.graphql');

/** Reads each request once, however many rules ask. */
export const createGraphqlReader = (
  /** Null when they could not be loaded. Nothing can be said about a request then. */
  tools: GraphqlTools | null,
  extraFields: string[],
  options?: BodyParserOptions
): GraphqlReader => {
  const documents = createDocuments();
  return (ctx) => {
    const state = ctx.state as Record<symbol, Promise<GraphqlRequest | null> | undefined>;
    return (state[READ] ??= tools
      ? readGraphql(tools, ctx, extraFields, options, documents)
      : Promise.resolve<GraphqlRequest>({ operations: [], unreadable: 'unknown' }));
  };
};
