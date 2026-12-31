# Settings

Everything can stay at its default. Settings go in `config/plugins`, and most can be environment variables, which win over the file.

A setting that does not exist or has a wrong value stops Strapi from starting. The error names the setting, and not its value, which may be a secret. A variable that starts with `SHIELD_` and does not exist only gives a warning in the log.

## All settings and their defaults

```js
// config/plugins.js
module.exports = {
  shield: {
    enabled: true,
    config: {
      mode: 'protect',
      lockdown: {
        enabled: false,
        admins: [],
        allowRoutes: [],
      },
      release: undefined,
      alerts: {},
      rules: {
        secretProbing: { action: 'block', alert: true, extraFields: [], ignoreRoutes: [] },
        passwordGuessing: { action: 'block', alert: true, threshold: 10 },
        siteLoginGuessing: { action: 'none', alert: true, threshold: 10 },
        resetAbuse: { action: 'block', alert: true, threshold: 5 },
        accountTakeover: { action: 'contain', alert: true },
        patternedReads: { action: 'none', alert: true, threshold: 50 },
        bulkRead: { action: 'none', alert: true, threshold: 20, records: 1000 },
        newAdmin: { action: 'none', alert: true },
        newCredential: { action: 'none', alert: true },
        dataTransfer: { action: 'none', alert: true },
        newLocation: { action: 'none', alert: false },
        uploadBurst: { action: 'none', alert: true, threshold: 50 },
        signupBurst: { action: 'none', alert: false, threshold: 20 },
      },
    },
  },
};
```

## `mode`

|              |                      |
| ------------ | -------------------- |
| **Values**   | `protect`, `observe` |
| **Default**  | `protect`            |
| **Variable** | `SHIELD_MODE`        |

`observe` reports everything and blocks nothing. A lockdown always protects, whatever this says.

## `lockdown`

See [Lockdown](../guide/lockdown).

### `lockdown.enabled`

Variable `SHIELD_LOCKDOWN`: `true` or `false`. Better set as a variable than in the file, so that you need no new version of your project to start one.

### `lockdown.admins`

Variable `SHIELD_LOCKDOWN_ADMINS`: emails, separated by commas. Capitals do not matter. Set but empty means nobody, also when the file has a list.

### `lockdown.allowRoutes`

A list of a method and a path, such as `POST /api/payments/webhook`. `/*` at the end stands for everything under it. File only. Parameters such as `:id` are not supported, and refused at startup.

## `release`

Variable `SHIELD_RELEASE`: the email of an admin to [restore](../guide/takeovers#restore-an-account). It is carried out once per value.

## `alerts`

| Setting                     | Variable                |                                                                             |
| --------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| `alerts.email.to`           | `SHIELD_EMAIL_TO`       | List of emails. In the variable, separated by commas.                       |
| `alerts.slack.url`          | `SHIELD_SLACK_URL`      |                                                                             |
| `alerts.discord.url`        | `SHIELD_DISCORD_URL`    |                                                                             |
| `alerts.teams.url`          | `SHIELD_TEAMS_URL`      |                                                                             |
| `alerts.webhook.url`        | `SHIELD_WEBHOOK_URL`    |                                                                             |
| `alerts.webhook.secret`     | `SHIELD_WEBHOOK_SECRET` | For the [signature](./events#check-the-signature)                           |
| `alerts.notify`             |                         | A function that gets the event                                              |
| `alerts.<channel>.minLevel` |                         | `info` (default), `warning` or `urgent`. For every channel except `notify`. |
| `alerts.log.minLevel`       |                         | The same for the server log                                                 |

A channel without an address is off. So `url: env('SHIELD_SLACK_URL')` is fine when the variable is not set.

## `rules`

Every rule has `action` and `alert`. Some have more. [Rules](./rules) explains each.

| Setting     | Variable                       |                                                                                                    |
| ----------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `action`    | `SHIELD_RULE_<RULE>_ACTION`    | The rule's own action, or `none` to only report. A rule that only reports cannot be made to block. |
| `alert`     | `SHIELD_RULE_<RULE>_ALERT`     | `true`, `false`, or a list of channels. In the variable, separated by commas.                      |
| `threshold` | `SHIELD_RULE_<RULE>_THRESHOLD` | A whole number above 0, for rules that count                                                       |

In a variable, the name of the rule is in capitals with underscores:

```bash
SHIELD_RULE_BULK_READ_ALERT=slack,email
SHIELD_RULE_PASSWORD_GUESSING_THRESHOLD=5
SHIELD_RULE_RESET_ABUSE_ACTION=none
```

### Settings of single rules

| Setting                      |                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `secretProbing.extraFields`  | Names of more fields to refuse in public queries, in any type                                                                    |
| `secretProbing.ignoreRoutes` | Routes this rule leaves alone, written like `allowRoutes`                                                                        |
| `bulkRead.records`           | Site users one caller may read within an hour, and records an admin may read from lists within 10 minutes, before it is reported |
| `bulkRead.threshold`         | Different pages of one list an admin may open within 10 minutes                                                                  |

## Turn it off

```js
// config/plugins.js
module.exports = { shield: { enabled: false } };
```
