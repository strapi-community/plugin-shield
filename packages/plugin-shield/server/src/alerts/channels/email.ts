import type { Core } from '@strapi/types';

import { facts, title } from '../format';
import type { Channel } from './index';

/** One channel per address, so that a bad one cannot make the others get an alert again. */
export const email = (to: string, strapi: Core.Strapi, site: string): Channel => ({
  name: 'email',
  async send(event, summary) {
    const subject = `Security alert for ${site}: ${title(event)}`.replace(/\s+/g, ' ');
    const text = [
      event.message,
      '',
      `Project: ${site}`,
      ...facts(event, summary).map(([label, value]) => `${label}: ${value}`),
      '',
      event.nextStep,
    ].join('\n');
    await strapi.plugin('email').service('email').send({ to, subject, text });
  },
});
