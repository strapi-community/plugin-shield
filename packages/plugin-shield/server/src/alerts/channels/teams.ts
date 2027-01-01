import { escapeMarkdown, facts, title } from '../format';
import type { Channel, Post } from './index';

export const teams = ({ url }: { url: string }, post: Post, site: string): Channel => ({
  name: 'teams',
  send: (event, summary, signal) =>
    post(
      url,
      JSON.stringify({
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                { type: 'TextBlock', text: title(event), weight: 'Bolder', wrap: true },
                { type: 'TextBlock', text: event.message, wrap: true },
                {
                  type: 'FactSet',
                  facts: [['Project', site] as [string, string], ...facts(event, summary)].map(
                    ([label, value]) => ({ title: label, value: escapeMarkdown(value) })
                  ),
                },
                { type: 'TextBlock', text: event.nextStep, wrap: true },
              ],
            },
          },
        ],
      }),
      signal
    ),
});
