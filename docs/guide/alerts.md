# Alerts

Use as many channels as you like. Each needs one setting.

| Channel                                | Environment variable                          | In the file          |
| -------------------------------------- | --------------------------------------------- | -------------------- |
| Email, through your project's provider | `SHIELD_EMAIL_TO`, separated by commas        | `alerts.email.to`    |
| Slack                                  | `SHIELD_SLACK_URL`                            | `alerts.slack.url`   |
| Discord                                | `SHIELD_DISCORD_URL`                          | `alerts.discord.url` |
| Microsoft Teams                        | `SHIELD_TEAMS_URL`                            | `alerts.teams.url`   |
| Any other service                      | `SHIELD_WEBHOOK_URL`, `SHIELD_WEBHOOK_SECRET` | `alerts.webhook`     |
| Your own function                      |                                               | `alerts.notify`      |

::: tip Use at least two
Attackers go for email first, and chat tools have outages. Send urgent alerts to a second channel.
:::

## Levels

| Level     | Means                  | Examples                                                        |
| --------- | ---------------------- | --------------------------------------------------------------- |
| `info`    | Good to have on record | A new admin or token                                            |
| `warning` | Look at it today       | Password guessing, unusual reads                                |
| `urgent`  | Look at it now         | A login that looks like a takeover, an account that was cut off |

`minLevel` sets the lowest level a channel gets. This sends everything to a chat channel, and only the worst to email:

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      alerts: {
        slack: { url: env('SHIELD_SLACK_URL') },
        email: { to: ['oncall@example.com'], minLevel: 'urgent' },
      },
    },
  },
});
```

## Per rule

`alert` turns a rule's alerts on or off, or sends them to certain channels only:

```js
// config/plugins.js
module.exports = {
  shield: {
    config: {
      alerts: {
        slack: { url: 'https://hooks.slack.com/services/...' },
        email: { to: ['security@example.com'] },
      },
      rules: {
        newAdmin: { alert: ['email'] },
        newLocation: { alert: true },
        patternedReads: { alert: false },
      },
    },
  },
};
```

::: warning
`alert` never changes what a rule blocks. That is `action`. A rule with `alert: false` still blocks, and still writes to the server log.
:::

## A flood does not fill your inbox

The first event is sent at once. The same thing again, meaning the same rule, account and route, is counted, and summed up every 15 minutes.

```mermaid
sequenceDiagram
  participant A as Attacker
  participant S as Shield
  participant Y as You
  A->>S: Guess 10
  S->>Y: An admin password is being guessed
  A->>S: Guesses 11 to 900
  Note over S: Counted, not sent
  S->>Y: After 15 minutes: 891 so far
  A->>S: Login from a new browser
  S->>Y: Urgent, at once
```

When one rule fires in more than 20 different ways within 15 minutes, the rest also comes as one summary. Urgent alerts always have room.

A channel that does not answer gets three tries within about 30 seconds. Then the failure is in the server log, without the channel's address.

## Your own function

`notify` gets the [event](../reference/events) as an object. It can do anything:

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      alerts: {
        notify: async (event) => {
          if (event.level !== 'urgent') return;
          await fetch('https://events.pagerduty.com/v2/enqueue', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              routing_key: env('PAGERDUTY_KEY'),
              event_action: 'trigger',
              dedup_key: `${event.rule}:${event.account?.id ?? ''}`,
              payload: { summary: event.message, source: 'strapi', severity: 'critical' },
            }),
          });
        },
      },
    },
  },
});
```

## The server log

Every event is a line of JSON that starts with `shield event`, whatever the channels say. That is what you want when you look back. To keep the small ones out of it:

```js
// config/plugins.js
module.exports = { shield: { config: { alerts: { log: { minLevel: 'warning' } } } } };
```

## What is in an alert

Which rule, which account, the route, the time, the address it came from, and what to do next. Never a password, a token, or what someone searched for.

The address can be forged unless your [proxy settings](../recipes/several-servers#the-address-behind-a-proxy) are right.
