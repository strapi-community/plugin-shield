import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createChannels } from '../src/alerts/channels';
import type { AlertsConfig, SecurityEvent } from '../src/types';

const event: SecurityEvent = {
  version: 1,
  id: 'evt-1',
  rule: 'secretProbing',
  level: 'warning',
  at: '2026-01-01T00:00:00.000Z',
  outcome: 'blocked',
  count: 3,
  route: 'GET /<!channel> <http[:]//x|y> @everyone [a](b)',
  field: 'password',
  account: { kind: 'admin', id: '7', email: 'ana@example.com' },
  address: '203.0.113.9',
  message: 'Refused.',
  nextStep: 'Upgrade.',
};

let server: Server;
let base = '';
let status = 200;
let requests: { headers: IncomingHttpHeaders; body: string }[] = [];
const mails: { to: string; subject: string; text: string }[] = [];
const strapi = {
  fetch,
  config: { get: () => 'https://cms.example.com' },
  plugin: () => ({ service: () => ({ send: async (mail: never) => void mails.push(mail) }) }),
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ headers: req.headers, body });
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
afterAll(() => void server.close());
beforeEach(() => {
  requests = [];
  status = 200;
});

const send = async (alerts: AlertsConfig, summary = false) => {
  const channels = createChannels({
    alerts,
    strapi: strapi as never,
    now: () => 1_700_000_000_000,
  });
  for (const channel of channels) await channel.send(event, summary, new AbortController().signal);
};

test('slack: attacker text cannot tag people or make links', async () => {
  await send({ slack: { url: base } });
  const text = requests[0].body;
  expect(JSON.parse(text).blocks.length).toBeGreaterThan(0);
  expect(text).not.toContain('<!channel>');
  expect(text).toContain('&lt;!channel&gt;');
  expect(text).toContain('password');
});

test('slack: escaping never pushes a block past what Slack accepts', async () => {
  const worst = '&'.repeat(201);
  const [channel] = createChannels({
    alerts: { slack: { url: base } },
    strapi: strapi as never,
    now: Date.now,
  });
  await channel.send(
    {
      ...event,
      route: worst,
      field: worst,
      address: worst,
      account: { kind: 'admin', id: '1', email: worst },
    },
    true,
    new AbortController().signal
  );
  const { blocks } = JSON.parse(requests[0].body);
  expect(
    Math.max(...blocks.map((block: { text: { text: string } }) => block.text.text.length))
  ).toBeLessThan(3000);
  expect(blocks.length).toBeLessThan(50);
});

test('discord: mentions are off and markdown is escaped', async () => {
  await send({ discord: { url: base } });
  const body = JSON.parse(requests[0].body);
  expect(body.allowed_mentions).toEqual({ parse: [] });
  expect(JSON.stringify(body.embeds)).toContain('\\\\[a\\\\]');
});

test('teams: an adaptive card with escaped markdown', async () => {
  await send({ teams: { url: base } });
  const body = JSON.parse(requests[0].body);
  expect(body.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
  expect(body.attachments[0].content.type).toBe('AdaptiveCard');
  expect(JSON.stringify(body)).toContain('\\\\[a\\\\]');
});

test('webhook: the raw event, signed with a timestamp', async () => {
  await send({ webhook: { url: base, secret: 'k' } }, true);
  const { headers, body } = requests[0];
  expect(JSON.parse(body)).toEqual({ ...event, summary: true });
  expect(headers['x-shield-timestamp']).toBe('1700000000000');
  expect(headers['x-shield-signature']).toBe(
    `sha256=${createHmac('sha256', 'k').update(`1700000000000.${body}`).digest('hex')}`
  );
});

test('webhook without a secret is not signed', async () => {
  await send({ webhook: { url: base } });
  expect(requests[0].headers['x-shield-signature']).toBeUndefined();
});

test('an error status is a failure', async () => {
  status = 500;
  await expect(send({ slack: { url: base } })).rejects.toThrow('HTTP 500');
});

test('email: one plain text mail per address, one-line subject', async () => {
  await send({ email: { to: ['a@example.com', 'b@example.com'] } });
  expect(mails.map(({ to }) => to)).toEqual(['a@example.com', 'b@example.com']);
  expect(mails[0].subject).not.toMatch(/[\r\n]/);
  expect(mails[0].text).toContain('Upgrade.');
  expect(mails[0].text).toContain('https://cms.example.com');
});

test('notify: calls the project function with the event', async () => {
  const calls: unknown[] = [];
  await send({ notify: async (e) => void calls.push(e) });
  expect(calls).toEqual([event]);
});

test('email: an address that fails is tried again on its own', async () => {
  mails.length = 0;
  const channels = createChannels({
    alerts: { email: { to: ['a@example.com', 'b@example.com'] } },
    strapi: strapi as never,
    now: () => 0,
  });
  expect(channels.map(({ name }) => name)).toEqual(['email', 'email']);
  await channels[1].send(event, false, new AbortController().signal);
  expect(mails.map(({ to }) => to)).toEqual(['b@example.com']);
});
