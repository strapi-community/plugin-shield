import { loginNames } from '../src/rules/login-guessing';

test('every name a login could be about counts', () => {
  expect(loginNames('ana')).toEqual(['ana']);
  expect(loginNames(['x', 'ana', 'x', '', 3])).toEqual(['x', 'ana']);
  expect(loginNames(undefined)).toEqual([]);
});

test('a long list cannot hide the one that is used, which is the first or the last', () => {
  const names = loginNames(['first', ...Array.from({ length: 5_000 }, (_v, i) => `x${i}`), 'last']);
  expect(names).toEqual(expect.arrayContaining(['first', 'last']));
  expect(names.length).toBeLessThanOrEqual(10);
});
