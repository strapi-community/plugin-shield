import { createCounters } from '../src/core/counters';
import { resetAbuse } from '../src/rules/reset-abuse';

const setup = (mode = 'protect') => {
  const report = vi.fn();
  const rule = resetAbuse(
    {
      config: { mode, rules: { resetAbuse: { action: 'block', threshold: 5 } } },
      counters: createCounters({ now: Date.now }),
      dispatcher: { report },
      now: Date.now,
    } as never,
    { admin: '/admin', rest: '/api', isGraphql: () => false } as never,
    { usable: true, isKnown: () => false, remember: () => {} },
    async () => null
  );
  const ask = async (path: string, extra = {}) => {
    const body: Record<string, unknown> = { email: 'Ana@example.com', ...extra };
    const ctx = { method: 'POST', path, state: {}, request: { ip: '', body } } as never;
    try {
      await rule.before!(ctx);
      return body.email === 'Ana@example.com' ? 'sent' : 'silent';
    } catch (error) {
      return (error as { status: number }).status;
    }
  };
  return { ask, report };
};
const times = async (count: number, run: () => Promise<unknown>) => {
  const seen = [];
  for (let i = 0; i < count; i += 1) seen.push(await run());
  return seen;
};

test.each([
  '/api/auth/sign-in/magic-link',
  '/api/auth/send-verification-email',
  '/api/auth/send-email-confirmation',
])('a flood of login mails through %s is refused', async (path) => {
  const { ask, report } = setup();
  expect(await times(7, () => ask(path))).toEqual([
    'sent',
    'sent',
    'sent',
    'sent',
    'sent',
    429,
    429,
  ]);
  expect(report).toHaveBeenCalledWith(
    expect.objectContaining({ rule: 'resetAbuse', outcome: 'blocked' })
  );
});

test.each([
  '/api/auth/email-otp/send-verification-otp',
  '/api/auth/email-otp/request-password-reset',
  '/api/auth/forget-password/email-otp',
])('codes from %s are only reported: a few wrong tries use one up', async (path) => {
  const { ask, report } = setup();
  const seen = await times(8, () => ask(path, { type: 'sign-in' }));
  expect(new Set(seen)).toEqual(new Set(['sent']));
  expect(report).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: 'none',
      message: expect.not.stringContaining('At most one email'),
    })
  );
});

test('something extra in the body does not get around the refusal', async () => {
  const { ask } = setup();
  const seen = await times(7, () =>
    ask('/api/auth/sign-in/magic-link', { type: 'forget-password' })
  );
  expect(seen.slice(-2)).toEqual([429, 429]);
});

test('in observe mode every mail goes out', async () => {
  const { ask, report } = setup('observe');
  const seen = await times(7, () => ask('/api/auth/sign-in/magic-link'));
  expect(new Set(seen)).toEqual(new Set(['sent']));
  expect(report).toHaveBeenCalledTimes(2);
});
