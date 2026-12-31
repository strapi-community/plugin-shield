import { describe as describeRequest } from '../src/core/request';

test('a token that is part of the address is left out', () => {
  const route = (path: string) =>
    describeRequest({ method: 'GET', path, state: {}, request: { ip: '' } } as never).route;
  expect(route('/api/auth/reset-password/abc123')).toBe('GET /api/auth/reset-password/…');
  expect(route('/API/auth//Reset-Password/abc/123')).toBe('GET /api/auth/reset-password/…');
  expect(route('/api/articles/abc123')).toBe('GET /api/articles/abc123');
});
