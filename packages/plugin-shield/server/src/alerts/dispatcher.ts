import { randomUUID } from 'node:crypto';

import {
  LEVELS,
  type AlertsConfig,
  type ChannelName,
  type Level,
  type NewEvent,
  type SecurityEvent,
  type ShieldConfig,
} from '../types';
import type { Channel } from './channels';

const GROUP_WINDOW = 15 * 60_000;
const SEND_TIMEOUT = 5_000;
const RETRY_AFTER = [2_000, 10_000];
const MAX_PENDING = 1_000;
/** Kept free for urgent alerts, so a flood of the others cannot hold them up. */
const URGENT_SHARE = 0.2;
/** New groups a rule may announce at once. Past this, an attacker is varying the request. */
const MAX_GROUPS_PER_RULE = 20;

interface Group {
  last: SecurityEvent;
  count: number;
  announced: number;
  /** Holds the events that came after the rule used up its groups. */
  isFlood: boolean;
}

export interface Dispatcher {
  /** Returns at once and never throws. */
  report(event: NewEvent): void;
  stop(): Promise<void>;
}

const TEXT_LIMIT = 200;

/** For text an attacker controls: one short line that no tool turns into a link. */
const clean = (text: string | undefined) => {
  if (text === undefined) return undefined;
  const line = String(text)
    .slice(0, TEXT_LIMIT * 2)
    .replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')
    .replaceAll('://', '[:]//')
    .trim();
  // Some tools refuse a whole message over one empty value.
  if (line === '') return '(unprintable)';
  return line.length > TEXT_LIMIT ? `${line.slice(0, TEXT_LIMIT)}…` : line;
};

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

export const createDispatcher = ({
  config,
  channels,
  now,
  log,
  maxPending = MAX_PENDING,
}: {
  config: ShieldConfig;
  channels: Channel[];
  now: () => number;
  log: { warn(line: string): unknown; error(line: string): unknown };
  maxPending?: number;
}): Dispatcher => {
  const groups = new Map<string, Group>();
  const groupsPerRule = new Map<string, number>();
  const timers = new Map<string, NodeJS.Timeout>();
  const pending = new Set<Promise<void>>();

  const minLevel = (name: ChannelName): Level => {
    const channel = config.alerts[name as keyof AlertsConfig];
    return (typeof channel === 'object' && channel.minLevel) || 'info';
  };

  const attempt = async (channel: Channel, event: SecurityEvent, summary: boolean) => {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('timeout'));
      }, SEND_TIMEOUT);
    });
    try {
      await Promise.race([channel.send(event, summary, controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  const deliver = async (channel: Channel, event: SecurityEvent, summary: boolean) => {
    for (let tries = 0; ; tries += 1) {
      try {
        await attempt(channel, event, summary);
        return;
      } catch {
        // The error text can hold the channel's address, which is a secret: never log it.
        if (tries === RETRY_AFTER.length) {
          log.error(`shield: alert ${event.id} could not be delivered to ${channel.name}`);
          return;
        }
        await wait(RETRY_AFTER[tries]);
      }
    }
  };

  /** False when there was no room, so that the caller can try again in the next summary. */
  const send = (event: SecurityEvent, summary: boolean): boolean => {
    const { alert } = config.rules[event.rule];
    if (alert === false) return true;
    const limit = event.level === 'urgent' ? maxPending : maxPending * (1 - URGENT_SHARE);
    let sent = true;
    for (const channel of channels) {
      const wanted = alert === true || alert.includes(channel.name);
      const loudEnough = LEVELS.indexOf(event.level) >= LEVELS.indexOf(minLevel(channel.name));
      if (!wanted || !loudEnough) continue;
      if (pending.size >= limit) {
        log.error(`shield: too many alerts are waiting, ${event.id} not sent to ${channel.name}`);
        sent = false;
        continue;
      }
      const delivery: Promise<void> = deliver(channel, event, summary).finally(() =>
        pending.delete(delivery)
      );
      pending.add(delivery);
    }
    return sent;
  };

  const closeWindow = (key: string) => {
    const group = groups.get(key);
    timers.delete(key);
    if (!group || group.count === group.announced) {
      if (groups.delete(key) && group && !group.isFlood) {
        const { rule } = group.last;
        groupsPerRule.set(rule, Math.max(0, (groupsPerRule.get(rule) ?? 0) - 1));
      }
      return;
    }
    if (send({ ...group.last, count: group.count }, true)) group.announced = group.count;
    openWindow(key);
  };

  const openWindow = (key: string) => {
    const timer = setTimeout(() => closeWindow(key), GROUP_WINDOW);
    timer.unref?.();
    timers.set(key, timer);
  };

  const add = (input: NewEvent) => {
    const event: SecurityEvent = {
      ...input,
      version: 1,
      id: randomUUID(),
      at: new Date(now()).toISOString(),
      count: 1,
      route: clean(input.route),
      field: clean(input.field),
      address: clean(input.address),
      account: input.account && { ...input.account, email: clean(input.account.email) },
    };

    if (LEVELS.indexOf(event.level) >= LEVELS.indexOf(minLevel('log'))) {
      log.warn(`shield event ${JSON.stringify(event)}`);
    }

    const { account } = event;
    const subject = account ? `${account.kind}:${account.id ?? account.email}` : '';
    // An urgent alert is about an account, so the route does not make it a new one.
    const isUrgent = event.level === 'urgent';
    const base = [event.rule, event.level, event.outcome];
    let key = [...base, subject, isUrgent ? '' : event.route].join('|');

    const open = groupsPerRule.get(event.rule) ?? 0;
    const isFlood = !isUrgent && !groups.has(key) && open >= MAX_GROUPS_PER_RULE;
    if (isFlood) key = [...base, 'overflow'].join('|');

    if (!groups.has(key)) {
      groups.set(key, { last: event, count: 1, announced: send(event, false) ? 1 : 0, isFlood });
      if (!isFlood) groupsPerRule.set(event.rule, open + 1);
      openWindow(key);
      return;
    }

    const group = groups.get(key) as Group;
    group.count += 1;
    group.last = event;
  };

  return {
    report(event) {
      try {
        add(event);
      } catch {
        log.error(`shield: an alert for ${event.rule} could not be created`);
      }
    },

    async stop() {
      for (const [key, timer] of [...timers]) {
        clearTimeout(timer);
        const group = groups.get(key);
        if (group && group.count > group.announced)
          send({ ...group.last, count: group.count }, true);
      }
      timers.clear();
      groups.clear();
      await Promise.race([Promise.allSettled([...pending]), wait(SEND_TIMEOUT)]);
    },
  };
};
