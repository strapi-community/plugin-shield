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
  ['/api/auth/email-otp/send-verification-otp', { type: 'sign-in' }],
  ['/api/auth/sign-in/magic-link', {}],
  ['/api/auth/send-verification-email', {}],
  ['/api/auth/send-email-confirmation', {}],
])('a flood of login mails through %s is refused', async (path, extra) => {
  const { ask, report } = setup();
  expect(await times(7, () => ask(path, extra))).toEqual([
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

test('a reset code asked for over and over gets the usual answer, and no mail', async () => {
  const { ask } = setup();
  const path = '/api/auth/email-otp/send-verification-otp';
  const seen = await times(6, () => ask(path, { type: 'forget-password' }));
  expect(seen.at(-1)).toBe('silent');
});

test('in observe mode every mail goes out', async () => {
  const { ask, report } = setup('observe');
  const seen = await times(7, () => ask('/api/auth/sign-in/magic-link'));
  expect(new Set(seen)).toEqual(new Set(['sent']));
  expect(report).toHaveBeenCalledTimes(2);
});
