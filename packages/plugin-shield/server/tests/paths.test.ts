import { sitePathOf } from '../src/core/paths';

test.each([
  ['/api/auth/sign-in/email', '/api/auth/sign-in/email'],
  ['/api/auth/x/../sign-in/email?a=b', '/api/auth/sign-in/email'],
  ['/api/auth/x/%2e%2e/sign-in/email', '/api/auth/sign-in/email'],
  ['/api/auth/sign-in\\email', '/api/auth/sign-in/email'],
  ['/API//auth/Sign-In/email/', '/api/auth/sign-in/email'],
  ['//x', '/x'],
  ['http://other.example/api/auth/x/../sign-in/email', '/api/auth/sign-in/email'],
  ['http://other.example/api/auth/sign-in/email?a=b', '/api/auth/sign-in/email'],
])('%s is %s', (url, expected) => {
  expect(sitePathOf({ url, path: url, state: {} } as never)).toBe(expected);
});
