import { facts, title } from '../format';
import type { Channel, Post } from './index';

/** Slack reads `<...>` as a mention or a link, so these three characters are all it takes. */
const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const slack = ({ url }: { url: string }, post: Post, site: string): Channel => ({
  name: 'slack',
  send: (event, summary, signal) => {
    const heading = escape(`${title(event)} (${site})`);
    // One block for each line. Slack refuses a whole message over one block that is too long,
    // and escaping can make attacker text five times longer.
    const lines = [
      `*${heading}*`,
      escape(event.message),
      ...facts(event, summary).map(([label, value]) => `${label}: ${escape(value)}`),
      escape(event.nextStep),
    ];
    return post(
      url,
      JSON.stringify({
        text: heading,
        blocks: lines.map((text) => ({
          type: 'section',
          text: { type: 'mrkdwn', text, verbatim: true },
        })),
      }),
      signal
    );
  },
});
