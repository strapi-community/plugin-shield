import { createHmac } from 'node:crypto';

import type { Channel, Post } from './index';

/**
 * Sends the event as it is. With a secret, the receiver can check who sent it and when:
 * the signature covers the timestamp, so an old request cannot be sent again.
 */
export const webhook = (
  { url, secret }: { url: string; secret?: string },
  post: Post,
  now: () => number
): Channel => ({
  name: 'webhook',
  send: (event, summary, signal) => {
    const body = JSON.stringify({ ...event, summary });
    if (!secret) return post(url, body, signal);
    const timestamp = String(now());
    const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return post(url, body, signal, {
      'x-shield-timestamp': timestamp,
      'x-shield-signature': `sha256=${signature}`,
    });
  },
});
