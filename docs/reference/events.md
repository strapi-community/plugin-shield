# Events and webhooks

Every channel gets the same event. The webhook sends it as JSON, `notify` as an object, and the server log as one line after `shield event`.

```json
{
  "version": 1,
  "id": "0b8e6f0e-3a52-4c53-9f0a-5f0f4bb0a6f1",
  "rule": "accountTakeover",
  "level": "urgent",
  "at": "2026-01-31T04:52:10.000Z",
  "outcome": "contained",
  "count": 1,
  "account": { "kind": "admin", "id": "3", "email": "ana@example.com" },
  "route": "POST /admin/api-tokens",
  "address": "203.0.113.9",
  "message": "…",
  "nextStep": "…",
  "summary": false
}
```

| Field      |                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `version`  | Of this format. New fields can be added without a new version.                                       |
| `id`       | Different for every event                                                                            |
| `rule`     | Name of the [rule](./rules)                                                                          |
| `level`    | `info`, `warning` or `urgent`                                                                        |
| `at`       | When it happened, in UTC                                                                             |
| `outcome`  | `blocked`, `contained`, or `none` when nothing was stopped                                           |
| `count`    | How often it has happened since the first alert about it                                             |
| `account`  | `kind` is `admin` or `site`. Not always there, like the fields below.                                |
| `route`    | Method and path, without the query                                                                   |
| `field`    | The field a query was about                                                                          |
| `address`  | Where the request came from. [Can be forged.](../recipes/several-servers#the-address-behind-a-proxy) |
| `message`  | What happened, in a sentence or two                                                                  |
| `nextStep` | What to do about it                                                                                  |
| `summary`  | Only in the webhook. `true` when this sums up repeats.                                               |

Text that came from outside is cut to 200 characters, on one line, and links in it do not work.

## Check the signature

Set a secret, and every request gets two headers:

- `x-shield-timestamp`: milliseconds since 1970
- `x-shield-signature`: `sha256=` and the HMAC-SHA256 of the timestamp, a dot, and the body

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function isFromShield(headers, rawBody, secret) {
  const timestamp = headers['x-shield-timestamp'] ?? '';
  // Older than five minutes: someone may be sending it again.
  if (Math.abs(Date.now() - Number(timestamp)) > 5 * 60_000) return false;

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const given = Buffer.from(headers['x-shield-signature'] ?? '');
  const wanted = Buffer.from(`sha256=${expected}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
```

Use the body exactly as it came in, before it is parsed.

## Answering

Any status from 200 to 299 counts as delivered. Otherwise Shield tries again after 2 and after 10 seconds, and waits 5 seconds for each answer. The same event can arrive twice, so use `id` to tell.
