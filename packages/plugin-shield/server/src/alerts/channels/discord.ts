import type { Level } from '../../types';
import { escapeMarkdown, facts, title } from '../format';
import type { Channel, Post } from './index';

const COLOURS: Record<Level, number> = { info: 0x4945ff, warning: 0xf29d41, urgent: 0xd02b20 };

export const discord = ({ url }: { url: string }, post: Post, site: string): Channel => ({
  name: 'discord',
  send: (event, summary, signal) =>
    post(
      url,
      JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: title(event),
            description: `${event.message}\n${event.nextStep}`,
            color: COLOURS[event.level],
            fields: facts(event, summary).map(([name, value]) => ({
              name,
              value: escapeMarkdown(value),
            })),
            footer: { text: site },
          },
        ],
      }),
      signal
    ),
});
