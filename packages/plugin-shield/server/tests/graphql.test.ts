import { createHash } from 'node:crypto';
import { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

import { parse, valueFromASTUntyped } from 'graphql';
import Koa from 'koa';
import bodyParser from 'koa-bodyparser';

import { createDocuments, neverRan, readGraphql, type GraphqlRequest } from '../src/core/graphql';

const tools = { parse, valueFromASTUntyped, bodyParser };
const app = new Koa();
/** A real Koa context for a request that was never sent. */
const context = (method: string, url: string, headers: Record<string, string> = {}, text = '') => {
  const req = Object.assign(Readable.from([Buffer.from(text)]), {
    method,
    url,
    headers,
    socket: {},
  });
  return app.createContext(req as never, new ServerResponse(req as never));
};
const post = (body: unknown, headers: Record<string, string> = {}) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return context(
    'POST',
    '/graphql',
    {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(text)),
      ...headers,
    },
    text
  );
};
const get = (querystring: string) => context('GET', `/graphql?${querystring}`);
const read = (body: unknown) => readGraphql(tools, post(body), []);
const field = (request: GraphqlRequest | null) =>
  request?.operations.map((op) => op.secret?.field ?? null);

test.each([
  [
    'filters argument',
    { query: '{ articles(filters: { createdBy: { password: { startsWith: "a" } } }) { title } }' },
  ],
  ['text argument', { query: '{ articles(sort: "password:asc") { title } }' }],
  ['list argument', { query: '{ articles(sort: ["title", "password"]) { title } }' }],
  [
    'variable',
    {
      query: 'query($f: X) { articles(filters: $f) { title } }',
      variables: { f: { and: [{ createdBy: { password: { gt: 'a' } } }] } },
    },
  ],
  [
    'variable default',
    { query: 'query($f: X = { password: { gt: "a" } }) { articles(filters: $f) { title } }' },
  ],
  [
    'variable inside filters',
    {
      query: 'query($v: X) { articles(filters: { createdBy: $v }) { title } }',
      variables: { v: { password: { gt: 'a' } } },
    },
  ],
  ['selection', { query: '{ articles { createdBy { password } } }' }],
  [
    'aliased selection in a fragment',
    { query: '{ articles { ...a } } fragment a on Article { x: password }' },
  ],
  ['nested field', { query: '{ me { posts(filters: { password: { gt: "a" } }) { title } } }' }],
])('finds a secret field in a %s', async (_name, body) => {
  expect(field(await read(body))).toEqual(['password']);
});

test.each([
  ['login', { query: 'mutation { login(input: { identifier: "a", password: "b" }) { jwt } }' }],
  [
    'login with variables',
    {
      query: 'mutation($i: X!) { login(input: $i) { jwt } }',
      variables: { i: { identifier: 'a', password: 'b' } },
    },
  ],
  [
    'resetPassword',
    {
      query:
        'mutation { resetPassword(password: "a", passwordConfirmation: "a", code: "x") { jwt } }',
    },
  ],
  [
    'a filter on another field',
    { query: '{ articles(filters: { title: { eq: "password" } }) { title } }' },
  ],
])('leaves %s alone', async (_name, body) => {
  expect(field(await read(body))).toEqual([null]);
});

test('reads the operation type, root fields and arguments', async () => {
  const request = await read({
    query: 'mutation($i: X!) { x: login(input: $i) { jwt } }',
    variables: { i: { identifier: 'ana' } },
  });
  expect(request).toEqual({
    unreadable: false,
    operations: [
      {
        type: 'mutation',
        runs: true,
        filters: [],
        rootFields: [{ name: 'login', args: { input: { identifier: 'ana' } } }],
        allRootFields: ['login'],
        secret: null,
      },
    ],
  });
});

test('collects the filters of fields at every level', async () => {
  const request = await read({
    query: '{ a(filters: { t: { gt: "x" } }) { b(filters: { u: { gt: "y" } }) { c } } }',
  });
  expect(request?.operations[0].filters.map(({ field: name }) => name)).toEqual(['a', 'b']);
});

test('reads root fields that come from a fragment', async () => {
  const request = await read({
    query:
      'mutation { ...a ... on Mutation { register(input: {}) { jwt } } } fragment a on Mutation { login(input: {}) { jwt } }',
  });
  expect(request?.operations[0].rootFields.map(({ name }) => name)).toEqual(['login', 'register']);
});

test('reads batches and GET requests', async () => {
  expect(
    (await read([{ query: '{ a }' }, { query: 'mutation { b }' }]))?.operations.map(
      ({ type }) => type
    )
  ).toEqual(['query', 'mutation']);
  expect(field(await readGraphql(tools, get('query=%7Ba%7Bpassword%7D%7D'), []))).toEqual([
    'password',
  ]);
});

test('hands the body on, so that the GraphQL plugin does not read it again', async () => {
  const ctx = post({ query: '{ a }' }) as unknown as {
    request: { body: unknown; rawBody: string };
  };
  await readGraphql(tools, ctx as never, []);
  expect(ctx.request.body).toEqual({ query: '{ a }' });
  expect(ctx.request.rawBody).toBe('{"query":"{ a }"}');
});

test('uses a body that was already read', async () => {
  const ctx = post('') as unknown as { request: { body: unknown } };
  ctx.request.body = { query: '{ a { password } }' };
  expect(field(await readGraphql(tools, ctx as never, []))).toEqual(['password']);
});

test.each([
  [
    'a persisted query never seen before',
    { extensions: { persistedQuery: { sha256Hash: 'x' } } },
    'hash',
  ],
  ['invalid syntax', { query: '{ a' }, 'unknown'],
  ['a huge document', { query: `{ ${'a '.repeat(10_001)} }` }, 'unchecked'],
  ['a fragment loop', { query: '{ ...a } fragment a on Q { ...a }' }, false],
])('%s', async (_name, body, unreadable) => {
  expect((await read(body))?.unreadable).toBe(unreadable);
});

test.each(['constructor', 'toString', 'hasOwnProperty'])(
  'a variable named %s hides nothing',
  async (name) => {
    const query = `query($${name}: X = { createdBy: { password: { gt: "a" } } }) { articles(filters: $${name}) { title } }`;
    expect(field(await read({ query }))).toEqual(['password']);
    expect(
      field(
        await read(
          `{"query":${JSON.stringify(query.replace(/ = .*?\) \{/, ') {'))},"variables":{"${name}":{"password":{"gt":"a"}}}}`
        )
      )
    ).toEqual(['password']);
  }
);

test('reads a GET request the way the GraphQL server does', async () => {
  const query = encodeURIComponent('query($f: X) { articles(filters: $f) { title } }');
  const variables = encodeURIComponent('{"f":{"password":{"gt":"a"}}}');
  expect(field(await readGraphql(tools, get(`query=${query}&variables=${variables}`), []))).toEqual(
    ['password']
  );
  expect(
    field(
      await readGraphql(
        tools,
        get(`x[query]=a&query=${query}&variables[a]=1&variables=${variables}`),
        []
      )
    )
  ).toEqual(['password']);
  expect(
    (await readGraphql(tools, get('query=%7Ba%7D&query=%7Ba%7Bpassword%7D%7D'), []))?.unreadable
  ).toBe('unchecked');
  expect(await readGraphql(tools, get(''), [])).toBeNull();
});

test('one large variable used many times cannot tie up the process', async () => {
  const uses = Array.from(
    { length: 500 },
    (_v, i) => `a${i}: articles(filters: $f) { title }`
  ).join(' ');
  const f = { or: Array.from({ length: 20_000 }, () => ({ title: { eq: 'x' } })) };
  const start = performance.now();
  expect((await read({ query: `query($f: X) { ${uses} }`, variables: { f } }))?.unreadable).toBe(
    'unchecked'
  );
  expect(performance.now() - start).toBeLessThan(500);
});

test('long text costs more to check than short text', async () => {
  const uses = Array.from({ length: 200 }, (_v, i) => `a${i}: articles(sort: $s) { title }`).join(
    ' '
  );
  const start = performance.now();
  expect(
    (await read({ query: `query($s: X) { ${uses} }`, variables: { s: 'a.'.repeat(400_000) } }))
      ?.unreadable
  ).toBe('unchecked');
  expect(performance.now() - start).toBeLessThan(500);
});

test('a persisted query is checked with the variables of each request', async () => {
  const query = 'query($f: X) { articles(filters: $f) { title } }';
  const extensions = {
    persistedQuery: { version: 1, sha256Hash: createHash('sha256').update(query).digest('hex') },
  };
  const documents = createDocuments();
  const reader = (body: unknown) => readGraphql(tools, post(body), [], {}, documents);
  expect((await reader({ extensions }))?.unreadable).toBe('hash');
  expect(
    await reader({ query, extensions, variables: { f: { title: { eq: 'x' } } } })
  ).toMatchObject({ unreadable: false });
  expect(field(await reader({ extensions, variables: { f: { password: { gt: 'a' } } } }))).toEqual([
    'password',
  ]);
  expect(
    await reader({
      extensions: {
        persistedQuery: { sha256Hash: extensions.persistedQuery.sha256Hash.toUpperCase() },
      },
    })
  ).toMatchObject({ unreadable: 'hash' });
});

test('the store of persisted queries is limited, and only holds text that matches its hash', () => {
  const documents = createDocuments({ maxChars: 100 });
  documents.add('wrong', 'a');
  expect(documents.get('wrong')).toBeUndefined();
  const hashes = Array.from({ length: 20 }, (_v, i) => {
    const text = `${i}`.padEnd(10, 'x');
    const hash = createHash('sha256').update(text).digest('hex');
    documents.add(hash, text);
    return hash;
  });
  expect(hashes.filter((hash) => documents.get(hash)).length).toBeLessThanOrEqual(10);
  expect(documents.get(hashes[19])).toBeDefined();
});

test('one fragment used by many operations is limited too', async () => {
  const body = `fragment f on Q { ${'a '.repeat(8_000)} }`;
  const operations = Array.from({ length: 50 }, (_v, i) => `query q${i} { ...f }`).join(' ');
  expect((await read({ query: `${operations} ${body}` }))?.unreadable).toBe('unchecked');
});

test('an oversized body or broken JSON gets the answer the GraphQL plugin would give', async () => {
  const big = { query: `{ a(b: "${'x'.repeat(2 * 1024 * 1024)}") }` };
  await expect(read(big)).rejects.toMatchObject({ error: { status: 413 } });
  await expect(read('{ broken')).rejects.toMatchObject({ error: { status: 400 } });
  await expect(readGraphql(tools, post(big), [], { jsonLimit: '5mb' })).resolves.toMatchObject({
    unreadable: false,
  });
});

test('reads a form body, which the GraphQL plugin accepts too', async () => {
  const ctx = post('query=%7B%20a%20%7B%20password%20%7D%20%7D', {
    'content-type': 'application/x-www-form-urlencoded',
  });
  expect(field(await readGraphql(tools, ctx, []))).toEqual(['password']);
});

test.each(['application/scim+json', 'application/json; charset=utf-8', 'APPLICATION/JSON'])(
  'reads %s',
  async (type) => {
    expect(
      field(
        await readGraphql(
          tools,
          post({ query: '{ a { password } }' }, { 'content-type': type }),
          []
        )
      )
    ).toEqual(['password']);
  }
);

test('reads a type the project added to the GraphQL body parser', async () => {
  const ctx = post({ query: '{ a { password } }' }, { 'content-type': 'application/x-mine' });
  expect(
    field(await readGraphql(tools, ctx, [], { extendTypes: { json: 'application/x-mine' } }))
  ).toEqual(['password']);
});

test('says so when it cannot read a content type', async () => {
  const ctx = post('x', { 'content-type': 'multipart/form-data; boundary=x' }) as unknown as {
    request: { body?: unknown };
  };
  expect(await readGraphql(tools, ctx as never, [])).toEqual({
    operations: [],
    unreadable: 'unknown',
  });
});

test('nesting that is too deep is unreadable, not a crash', async () => {
  const deep = `{ ${'a{'.repeat(4_900)} b ${'}'.repeat(4_900)} }`;
  expect(await read({ query: deep })).toMatchObject({ operations: expect.any(Array) });
});

test('many operations or a long batch are unreadable', async () => {
  const many = Array.from({ length: 60 }, (_v, i) => `query q${i} { a }`).join(' ');
  expect((await read({ query: many }))?.unreadable).toBe('unchecked');
  expect((await read(Array(11).fill({ query: '{ a }' })))?.unreadable).toBe('unchecked');
});

test('root fields that will not run are left out, and still checked', async () => {
  const query =
    'mutation a { forgotPassword(email: "a") { ok } } mutation b($no: Boolean!) { x @skip(if: true) y @include(if: $no) z @skip(if: false) }';
  const request = await read({ query, operationName: 'b', variables: { no: false } });
  expect(
    request?.operations.map(({ runs, rootFields }) => [runs, rootFields.map(({ name }) => name)])
  ).toEqual([
    [false, ['forgotPassword']],
    [true, ['z']],
  ]);
  expect(field(await read({ query: '{ a @skip(if: true) { password } }' }))).toEqual(['password']);
});

test.each([
  [{ errors: [{}] }, true],
  [[{ errors: [{}] }, { errors: [{}] }], true],
  [{ data: null, errors: [{}] }, false],
  [{ data: { a: null }, errors: [{}] }, false],
  [[{ errors: [{}] }, { data: { a: 1 } }], false],
  ['not json', false],
])('an answer of %j shows that nothing ran: %s', (body, expected) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  expect(neverRan({ body: text } as never)).toBe(expected);
});

test('knows which operation runs, however it is named', async () => {
  const query = 'query a { x: __typename } query b { y: __typename }';
  const runs = async (operationName?: string) => {
    const search = new URLSearchParams({ query, ...(operationName ? { operationName } : {}) });
    const ctx = { method: 'GET', querystring: String(search), state: {} } as never;
    return (await readGraphql(tools, ctx, []))?.operations.map((operation) => operation.runs);
  };
  expect(await runs('b')).toEqual([false, true]);
  // The server refuses these. Should one ever not, it is better to have looked at everything.
  expect(await runs()).toEqual([true, true]);
  expect(await runs('c')).toEqual([true, true]);
  const twice = {
    method: 'GET',
    querystring: 'query={a}&operationName=a&operationName=b',
    state: {},
  };
  expect((await readGraphql(tools, twice as never, []))?.unreadable).toBe('unchecked');
});
