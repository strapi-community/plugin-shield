import { parse as parseQuery } from 'qs';

import { isUnder, matchesRoute, normalizePath } from '../src/core/paths';
import { createAreas } from '../src/core/request';
import { findSecretField, passwordFields, tokenFields } from '../src/rules/secret-field';

/** The options Strapi's own query parser uses. */
const parse = (query: string) =>
  parseQuery(query, { strictNullHandling: true, arrayLimit: 100, depth: 20 });

test.each([
  ['filters[createdBy][resetPasswordToken][$startsWith]=a', 'resetPasswordToken'],
  ['filters[$or][0][author][password][$gt]=a', 'password'],
  ['filters[author.password][$ne]=x', 'password'],
  ['fields=author.password', 'password'],
  ['fields=title,author.password:x', 'password'],
  ['fields[0]=confirmationToken', 'confirmationToken'],
  ['custom[author][resetPasswordToken]=a', 'resetPasswordToken'],
  [`filters${'[a]'.repeat(25)}[password]=x`, 'password'],
])('finds the field in %s', (query, field) => {
  expect(findSecretField(parse(query), [])?.field).toBe(field);
});

test.each([
  'filters[title][$eq]=password',
  '_q=resetPasswordToken',
  'sort=passwordless:asc',
  'filters[passwordHint][$eq]=x',
  'password=x',
  'populate=*',
  'populate[author][fields][0]=name',
])('ignores %s', (query) => {
  expect(findSecretField(parse(query), [])).toBeNull();
});

test("the keys of Strapi's own tokens count, unless the project has a field of that name", () => {
  const article = (name: string) => ({
    'api::a.a': { attributes: { [name]: { type: 'string' } } },
  });
  const own = { 'admin::api-token': { attributes: { accessKey: { type: 'text' } } } };
  expect(tokenFields([own, article('title')])).toEqual(['accessKey', 'encryptedKey']);
  expect(tokenFields([own, article('accessKey')])).toEqual(['encryptedKey']);
  expect(tokenFields([own, { 'menu.item': article('encryptedKey')['api::a.a'] }])).toEqual([
    'accessKey',
  ]);
  const query = parse('custom[encrypted_key]=a');
  expect(findSecretField(query, ['encryptedKey'])?.field).toBe('encryptedKey');
});

test('the tokens the End Users plugin keeps count when it is there', () => {
  const session = { 'plugin::end-users.session': { attributes: { token: { type: 'string' } } } };
  const fields = ['accessToken', 'refreshToken', 'idToken', 'backupCodes'];
  expect(tokenFields([session])).toEqual(expect.arrayContaining(fields));
  expect(tokenFields([{}])).toEqual(['accessKey', 'encryptedKey']);
  const own = { 'api::a.a': { attributes: { idToken: { type: 'string' } } } };
  expect(tokenFields([session, own])).not.toContain('idToken');
});

test('says where the query went, as Strapi does in its own errors', () => {
  const find = (query: string) => findSecretField(parse(query), []);
  expect(find('filters[$and][0][createdBy][password][$gt]=a')).toEqual({
    field: 'password',
    param: 'filters',
    key: 'createdBy',
  });
  expect(find('filters[password][$gt]=a')).toEqual({
    field: 'password',
    param: 'filters',
    key: 'password',
  });
  expect(find('fields=author.password')).toEqual({
    field: 'password',
    param: 'fields',
    key: 'author',
  });
});

test('a project can add its own fields', () => {
  expect(findSecretField(parse('filters[tax_number][$gt]=1'), ['taxNumber'])?.field).toBe(
    'taxNumber'
  );
});

test('a very large query is searched without running out of stack', () => {
  let query: Record<string, unknown> = { password: 'x' };
  for (let i = 0; i < 50_000; i += 1) query = { a: query };
  expect(findSecretField({ filters: query }, [])?.field).toBe('password');
});

test.each([
  ['/api/articles', '/api/articles'],
  ['/API/Articles/', '/api/articles'],
  ['//api///articles//', '/api/articles'],
  ['/api/%61rticles', '/api/articles'],
  ['/', '/'],
  ['/api/%E0%A4%A', '/api/%e0%a4%a'],
])('normalizes %s', (raw, expected) => {
  expect(normalizePath(raw)).toBe(expected);
});

test('matches a route by method and path, with a star for the rest', () => {
  expect(matchesRoute(['GET /api/articles'], 'GET', '/api/articles')).toBe(true);
  expect(matchesRoute(['GET /api/articles'], 'GET', '/api/articles/1')).toBe(false);
  expect(matchesRoute(['GET /api/Articles/*'], 'GET', '/api/articles/1')).toBe(true);
  expect(matchesRoute(['GET /api/articles'], 'POST', '/api/articles')).toBe(false);
  expect(matchesRoute(['GET /api//Articles/'], 'GET', '/api/articles')).toBe(true);
});

test.each([
  ['/api', '/api', true],
  ['/api/articles', '/api', true],
  ['/apis', '/api', false],
  ['/articles', '/', true],
])('%s under %s is %s', (path, prefix, expected) => {
  expect(isUnder(path, prefix)).toBe(expected);
});

test.each([
  ['', '/dashboard'],
  ['/', '/admin'],
  ['/v1/', '/dashboard'],
  ['/v1', '/'],
  ['/v1', '/v1/panel'],
])('finds the areas with an API at "%s" and the panel at "%s"', (prefix, panel) => {
  const values: Record<string, unknown> = { 'api.rest.prefix': prefix, 'admin.path': panel };
  const strapi = {
    config: { get: (key: string, fallback: unknown) => values[key] ?? fallback },
    plugin: () => ({ config: () => '/graphql' }),
  };
  const areas = createAreas({ strapi: strapi as never });
  const at = (path: string) => ({ path, state: {} }) as never;
  const api = prefix.startsWith('/v1') ? '/v1/articles' : '/articles';
  expect([
    areas.isRest(at(api)),
    areas.isRest(at('/admin/users')),
    areas.isRest(at('/graphql')),
  ]).toEqual([true, false, false]);
  expect([areas.isAdmin(at('/admin/users')), areas.isGraphql(at('/graphql/'))]).toEqual([
    true,
    true,
  ]);
});

test('collects the password fields of the project', () => {
  const types = {
    a: { attributes: { pin: { type: 'password' }, title: { type: 'string' } } },
    b: { attributes: { secretCode: { type: 'password' } } },
  };
  expect(passwordFields([types]).sort()).toEqual(['pin', 'secretCode']);
});
