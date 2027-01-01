import type { Core } from '@strapi/types';

import type { AlertsConfig, ChannelName, SecurityEvent } from '../../types';
import { discord } from './discord';
import { email } from './email';
import { slack } from './slack';
import { teams } from './teams';
import { webhook } from './webhook';

export interface Channel {
  name: ChannelName;
  send(event: SecurityEvent, summary: boolean, signal: AbortSignal): Promise<void>;
}

/** Posts JSON. An error carries the status only, never the address, which is a secret. */
export type Post = (
  url: string,
  body: string,
  signal: AbortSignal,
  headers?: Record<string, string>
) => Promise<void>;

export const createChannels = ({
  alerts,
  strapi,
  now,
}: {
  alerts: AlertsConfig;
  strapi: Core.Strapi;
  now: () => number;
}): Channel[] => {
  const post: Post = async (url, body, signal, headers = {}) => {
    const response = await strapi.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
      signal,
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  };
  const site = String(strapi.config.get('server.absoluteUrl') || 'this Strapi project');

  const channels: Channel[] = [];
  for (const to of alerts.email?.to ?? []) channels.push(email(to, strapi, site));
  if (alerts.slack) channels.push(slack(alerts.slack, post, site));
  if (alerts.discord) channels.push(discord(alerts.discord, post, site));
  if (alerts.teams) channels.push(teams(alerts.teams, post, site));
  if (alerts.webhook) channels.push(webhook(alerts.webhook, post, now));
  if (alerts.notify) {
    const { notify } = alerts;
    channels.push({ name: 'notify', send: async (event) => void (await notify(event)) });
  }
  return channels;
};
