import type { AlertsConfig, NewEvent, SecurityEvent } from '../src/types';
import type { Channel } from '../src/alerts/channels';
import { createDispatcher } from '../src/alerts/dispatcher';
import { resolveConfig } from '../src/config/resolve';

const MINUTE = 60_000;
const event = (extra: Partial<NewEvent> = {}): NewEvent => ({
  rule: 'secretProbing',
  level: 'warning',
  outcome: 'blocked',
  route: 'GET /api/articles',
  field: 'password',
  message: 'm',
  nextStep: 'n',
  ...extra,
});

const setup = (
  options: {
    rules?: object;
    alerts?: AlertsConfig;
    sends?: Record<string, Channel['send']>;
    maxPending?: number;
  } = {}
) => {
  const got: Record<string, { event: SecurityEvent; summary: boolean }[]> = {
    slack: [],
    email: [],
  };
  const lines: string[] = [];
  const channel = (name: 'slack' | 'email'): Channel => ({
    name,
    send:
      options.sends?.[name] ?? (async (e, summary) => void got[name].push({ event: e, summary })),
  });
  const dispatcher = createDispatcher({
    config: { ...resolveConfig({ rules: options.rules }, {}), alerts: options.alerts ?? {} },
    channels: [channel('slack'), channel('email')],
    now: Date.now,
    maxPending: options.maxPending,
    log: { warn: (line: string) => lines.push(line), error: (line: string) => lines.push(line) },
  });
  return { dispatcher, got, lines, tick: (ms = 0) => vi.advanceTimersByTimeAsync(ms) };
};

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') }));
afterEach(() => void vi.useRealTimers());

test('sends the first event at once and one summary for the rest', async () => {
  const { dispatcher, got, tick } = setup();
  for (let i = 0; i < 101; i += 1) dispatcher.report(event());
  await tick();
  expect(got.slack).toHaveLength(1);
  expect(got.slack[0]).toMatchObject({
    summary: false,
    event: { version: 1, count: 1, at: '2026-01-01T00:00:00.000Z' },
  });
  await tick(15 * MINUTE);
  expect(got.slack).toHaveLength(2);
  expect(got.slack[1]).toMatchObject({ summary: true, event: { count: 101 } });
  await tick(60 * MINUTE);
  expect(got.slack).toHaveLength(2);
});

test('another account or route is its own group, and urgent never waits', async () => {
  const { dispatcher, got, tick } = setup();
  dispatcher.report(event());
  dispatcher.report(event({ route: 'GET /api/pages' }));
  dispatcher.report(event({ account: { kind: 'admin', id: '1' } }));
  dispatcher.report(event({ level: 'urgent' }));
  await tick();
  expect(got.slack).toHaveLength(4);
});

test('an attacker who varies the route cannot flood a channel', async () => {
  const { dispatcher, got, tick } = setup();
  for (let i = 0; i < 500; i += 1) dispatcher.report(event({ route: `GET /api/${i}` }));
  await tick();
  expect(got.slack).toHaveLength(21);
  await tick(15 * MINUTE);
  expect(got.slack).toHaveLength(22);
  expect(got.slack[21]).toMatchObject({ summary: true, event: { count: 480 } });
});

test('a flood does not hide an event with another level or outcome', async () => {
  const { dispatcher, got, tick } = setup();
  for (let i = 0; i < 500; i += 1)
    dispatcher.report(event({ route: `GET /api/${i}`, level: 'info', outcome: 'none' }));
  dispatcher.report(event());
  await tick();
  expect(
    got.slack.filter(({ event: e }) => e.level === 'warning' && e.outcome === 'blocked')
  ).toHaveLength(1);
});

test('urgent events for one account are one group, whatever the route', async () => {
  const { dispatcher, got, tick } = setup();
  for (let i = 0; i < 50; i += 1) {
    dispatcher.report(
      event({ level: 'urgent', route: `GET /${i}`, account: { kind: 'admin', id: '1' } })
    );
  }
  await tick();
  expect(got.slack).toHaveLength(1);
});

test('text that prints as nothing gets a visible placeholder', async () => {
  const { dispatcher, got, tick } = setup();
  dispatcher.report(event({ field: '\u200b\u0000 ' }));
  await tick();
  expect(got.slack[0].event.field).toBe('(unprintable)');
});

test('alert settings and levels choose the channels; the log always gets it', async () => {
  const off = setup({ rules: { secretProbing: { alert: false } } });
  off.dispatcher.report(event());
  await off.tick();
  expect([off.got.slack.length, off.got.email.length, off.lines.length]).toEqual([0, 0, 1]);

  const some = setup({ rules: { secretProbing: { alert: ['slack'] } } });
  some.dispatcher.report(event());
  await some.tick();
  expect([some.got.slack.length, some.got.email.length, some.lines.length]).toEqual([1, 0, 1]);

  const level = setup({ alerts: { email: { to: ['a@b.c'], minLevel: 'urgent' } } });
  level.dispatcher.report(event());
  level.dispatcher.report(event({ level: 'urgent' }));
  await level.tick();
  expect([level.got.slack.length, level.got.email.length]).toEqual([2, 1]);
});

test('attacker text is cut, defanged and stripped of control characters', async () => {
  const { dispatcher, got, tick } = setup();
  dispatcher.report(
    event({ route: `GET /a\r\nBcc: x\u202e https://evil.test/${'x'.repeat(500)}` })
  );
  await tick();
  const { route } = got.slack[0].event;
  expect(route).not.toMatch(/[\r\n\u202e]|:\/\//);
  expect(route!.length).toBeLessThanOrEqual(201);
});

test('a channel that hangs or fails does not affect the caller or other channels', async () => {
  let tries = 0;
  const { dispatcher, got, lines, tick } = setup({
    sends: {
      slack: async () => {
        tries += 1;
        if (tries === 1) return new Promise<void>(() => {});
        throw new Error('POST https://hooks.slack.test/SECRET failed');
      },
    },
  });
  dispatcher.report(event());
  await tick();
  expect(got.email).toHaveLength(1);
  await tick(5_000 + 2_000 + 10_000);
  expect(tries).toBe(3);
  const failures = lines.filter((line) => line.includes('could not be delivered'));
  expect(failures).toHaveLength(1);
  expect(failures[0]).toContain('slack');
  expect(lines.join()).not.toContain('SECRET');
  await tick(60_000);
  expect(tries).toBe(3);
});

test('deliveries that wait are limited, with room kept for urgent ones, and drops are logged', async () => {
  const started: string[] = [];
  const { dispatcher, lines } = setup({
    maxPending: 50,
    sends: {
      slack: (e) => {
        started.push(e.level);
        return new Promise(() => {});
      },
      email: () => new Promise(() => {}),
    },
  });
  for (const rule of ['secretProbing', 'bulkRead', 'newAdmin'] as const) {
    for (let i = 0; i < 20; i += 1) dispatcher.report(event({ rule, route: `GET /${i}` }));
  }
  expect(started).toHaveLength(20);
  for (let i = 0; i < 20; i += 1)
    dispatcher.report(event({ level: 'urgent', account: { kind: 'admin', id: `${i}` } }));
  expect(started.filter((level) => level === 'urgent')).toHaveLength(5);
  expect(lines.some((line) => line.includes('too many alerts are waiting'))).toBe(true);
});

test('stop sends the pending summary', async () => {
  const { dispatcher, got, tick } = setup();
  dispatcher.report(event());
  dispatcher.report(event());
  await tick();
  await dispatcher.stop();
  expect(got.slack[1]).toMatchObject({ summary: true, event: { count: 2 } });
});
