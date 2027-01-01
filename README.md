<div align="center">

![Shield: attack detection for Strapi 5](assets/banner.png)

Plugin to detect, block and alert on attacks against your Strapi server.

[![npm](https://img.shields.io/npm/v/@strapi-community/plugin-shield?color=4945ff&label=npm)](https://www.npmjs.com/package/@strapi-community/plugin-shield)
[![downloads](https://img.shields.io/npm/dm/@strapi-community/plugin-shield?color=4945ff)](https://www.npmjs.com/package/@strapi-community/plugin-shield)
[![tests](https://github.com/strapi-community/plugin-shield/actions/workflows/tests.yml/badge.svg)](https://github.com/strapi-community/plugin-shield/actions/workflows/tests.yml)
![Strapi 5](https://img.shields.io/badge/Strapi-5.0.0%2B-4945ff)
![No runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-2ea44f)
[![license](https://img.shields.io/npm/l/@strapi-community/plugin-shield?color=555)](LICENSE)

[Install](#-installation) · [Rules](#-rules) · [Lockdown](#-lockdown) · [Alerts](#-alerts) · [Settings](#-settings) · [Good to know](#-good-to-know)

</div>

---

Shield is a server middleware that checks the requests coming into Strapi 5. Requests that are clearly an attack get blocked, suspicious ones are logged and sent to you as an alert, and an admin account that looks taken over is logged out and blocked. It works with both Community and Enterprise and doesn't need any external service.

![02:14: someone tries hundreds of passwords, each from another address. Blocked. 02:20: you log in to the same account in the browser you always use. Let in. 04:51: they come back with the right password. Urgent alert. 04:52: they create an API token to keep a way in. Cut off: refused, and logged out everywhere.](assets/takeover.png)

## ✨ Features

|                    |                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 🛑 **Blocks**      | Queries on password and token fields. Password guessing, also when every try comes from another address. Floods of reset and login emails. |
| 👀 **Notices**     | Values read out one character at a time, bulk copying, data transfers, new admins, tokens and webhooks, bursts of uploads and sign-ups.    |
| ✂️ **Contains**    | An admin account that was attacked, then used from a new browser, then used for something only its owner should do.                        |
| 🚨 **Lockdown**    | One environment variable. Your site stays readable, and only the admins you name get in.                                                   |
| 📣 **Tells you**   | Email, Slack, Discord, Teams, a signed webhook, or your own function. Repeats are summed up, so a flood does not fill your inbox.          |
| 🥷 **Keeps quiet** | No page in the admin panel, and no entry in the list of plugins, so someone who breaks in is unlikely to notice it.                        |

A visitor's request costs no extra database query, and alerts never contain passwords, tokens, or what someone searched for.

> [!IMPORTANT]
> Shield is a second line of defence. It does not replace updating Strapi and its plugins, strong passwords, or two-factor login. It cannot stop a flood of traffic (DDoS), or someone who already controls your server.

📖 **[Read the documentation](https://strapi-community.github.io/plugin-shield/)** for diagrams, every setting, and complete configurations for different kinds of projects.

## 🚦 Current status

**Beta.** It is tested in a Strapi app on 5.0.0, 5.23.0, 5.24.0 and 5.68.0, and on 5.68.0 also with replayed attacks and normal traffic, but it has not seen many real projects yet. Start in [observe mode](#watch-first), and please [report](https://github.com/strapi-community/plugin-shield/issues/new/choose) anything normal that it refuses.

## 🛑 Foreword

The lead maintainer works at Strapi, but this is a community plugin, maintained in free time. It is not an official product of Strapi, and no agreement you have with Strapi covers it, including Enterprise and Cloud plans.

## 🖐 Requirements

- Strapi 5.0.0 or later, Community or Enterprise
- The Node versions your Strapi supports
- SQLite, PostgreSQL or MySQL
- To stop password guessing and takeovers: the admin panel and the server at the same address, which is Strapi's default

## ⏳ Installation

```bash
npm install @strapi-community/plugin-shield
```

```bash
yarn add @strapi-community/plugin-shield
```

```bash
pnpm add @strapi-community/plugin-shield
```

That is all. It is on from the next start, and the server log says so:

```
shield active (mode: protect, lockdown: off)
```

### Watch first

```bash
SHIELD_MODE=observe
```

Leave it like this for a week or two. Shield then reports what it would do and blocks nothing. Tune the rules that are too noisy, then remove the variable.

### Hear about it

One line is enough to get alerts. There are [more channels](#-alerts).

```bash
SHIELD_SLACK_URL=https://hooks.slack.com/services/...
```

## 🎯 Rules

| Rule                | Fires when                                                                                                                              | Does                                                                     | Alert |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----- |
| `secretProbing`     | A public REST or GraphQL query filters, sorts or selects on a password or token field                                                   | Blocks                                                                   | on    |
| `passwordGuessing`  | 10 failed logins to one admin account within 10 minutes, from any address                                                               | Blocks new browsers                                                      | on    |
| `resetAbuse`        | More than 5 password resets, login links or login codes for one account within an hour, or 5 invalid reset links within 10 minutes      | Limits resets and links to one every 10 minutes. Codes are only reported | on    |
| `accountTakeover`   | See [Takeovers](#takeovers)                                                                                                             | Cuts the account off                                                     | on    |
| `siteLoginGuessing` | 10 failed logins to one site user, or one address failing on 10 accounts, within 10 minutes                                             | Reports                                                                  | on    |
| `patternedReads`    | 50 different partial values tested on the same field within 10 minutes                                                                  | Reports                                                                  | on    |
| `bulkRead`          | More than 1,000 site users read by one caller within an hour, or 1,000 records or 20 pages of a list read by an admin within 10 minutes | Reports                                                                  | on    |
| `dataTransfer`      | A remote data transfer is opened                                                                                                        | Reports                                                                  | on    |
| `newAdmin`          | An admin is created, or roles or role permissions change                                                                                | Reports                                                                  | on    |
| `newCredential`     | An API token, transfer token or webhook is created or changed                                                                           | Reports                                                                  | on    |
| `uploadBurst`       | 50 uploads by one caller within 10 minutes                                                                                              | Reports                                                                  | on    |
| `newLocation`       | An admin logs in from a new browser                                                                                                     | Reports                                                                  | off   |
| `signupBurst`       | 20 sign-ups within 10 minutes                                                                                                           | Reports                                                                  | off   |

<details>
<summary><b>Which fields are refused, and what if my site needs one?</b></summary>

`secretProbing` refuses public queries on `password`, `resetPasswordToken`, `registrationToken` and `confirmationToken`, on every field of type password in your own types, and on your `extraFields`. It also refuses `accessKey` and `encryptedKey`, and with the End Users plugin `accessToken`, `refreshToken`, `idToken` and `backupCodes`, unless one of your own types has a field of that name. It goes by name: if your site needs to query one of these, add the route to `ignoreRoutes`. Shield then no longer checks that route for any of these fields.

</details>

### Password guessing

While someone is guessing an admin's password, logins from browsers that account has not used before are refused, even with the right password. Browsers it has used keep working, so a stranger cannot lock you out of your own computer.

On a new device, wait until nobody has tried for 10 minutes. Your own attempts count too. If the guessing never stops, see [Restoring an account](#restoring-an-account).

Shield recognises a browser by a signed cookie, not by its address, because addresses can be forged. **This needs the admin panel and the server at the same address** (protocol, domain and port), with the panel served by Strapi. Otherwise guessing and takeovers are reported but not stopped, and a warning at startup says so.

### Takeovers

An account is cut off when three things come together:

1. It was under attack within the last 24 hours: its password was being guessed, or resets were being abused.
2. Someone then logged in from a new browser.
3. That login does something an attacker would do next: create or open a token, create a webhook or admin, change roles, login settings or the account's own email or password, or read more than 200 records from lists. [The full list](https://strapi-community.github.io/plugin-shield/guide/takeovers#dangerous-steps)

The first two only send an urgent alert. Opening the admin panel and writing content is fine, also from the new browser. At the third, Shield refuses the request, logs the account out everywhere, deactivates it, makes its password useless, and expires the tokens it created in the last 24 hours. Wrong passwords alone never cause this.

**If the new browser really was the admin,** they should leave tokens, webhooks, admins and roles alone there until 24 hours after the last attack, or use a browser they used before. If attacks keep coming, another Super Admin can make the change.

**With two-factor login for admins,** on versions of Strapi that have it, none of this applies to someone who logs in with their second factor: that proves who they are, and their browser is known from then on.

This has a limit: after those 24 hours, the login counts as normal. Someone who waits that long is not cut off, so act on the urgent alert.

**A password that was stolen, not guessed,** works on the first try and looks like an admin on a new computer. Shield does not stop that. Turn on the alert of `newLocation` to hear about every login from a new browser, and use two-factor login or single sign-on.

### Restoring an account

- **Another Super Admin** activates the account in the admin panel and sets a new password.
- **If there is nobody else**, set `SHIELD_RELEASE` to the account's email and restart. The server log shows a link to set a new password, and it is also sent to the account's email address. It works once, for an hour. Open it in the browser you will use.

Remove the variable afterwards. To run it again for the same account, add something after a `#`, such as `ana@example.com#2`.

## 🚨 Lockdown

For when an attack is happening and you need time. Public pages keep working, almost everything else stops.

```bash
SHIELD_LOCKDOWN=true
SHIELD_LOCKDOWN_ADMINS=ana@example.com,bo@example.com
```

| During lockdown                                                                                                 |                                                                |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Public reads, and reads with an API token                                                                       | Work                                                           |
| Logins of site users with a password                                                                            | Work                                                           |
| Everything that writes: content, uploads, sign-ups, resets, GraphQL mutations, custom routes that are not `GET` | Refused                                                        |
| Social logins, magic links and emailed login codes of site users                                                | Refused, because they can create accounts                      |
| Admin panel                                                                                                     | Only for the listed emails. **Without a list, nobody gets in** |
| Data transfers, new admins (also through single sign-on), admin API tokens, MCP                                 | Refused                                                        |

It needs a restart, and on Strapi Cloud a redeploy. All admins are logged out once when it starts. It cannot be turned off from the admin panel, and it protects even when `mode` is `observe`.

If your site depends on incoming requests, such as a payment provider's webhook, list them **before** you need lockdown:

```js
// config/plugins.js
module.exports = {
  shield: {
    config: {
      lockdown: { allowRoutes: ['POST /api/payments/webhook'] },
    },
  },
};
```

## 📣 Alerts

Every channel is optional, and you can use several.

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      alerts: {
        email: { to: ['security@example.com'], minLevel: 'urgent' },
        slack: { url: env('SHIELD_SLACK_URL') },
        discord: { url: env('SHIELD_DISCORD_URL') },
        teams: { url: env('SHIELD_TEAMS_URL') },
        webhook: { url: env('SHIELD_WEBHOOK_URL'), secret: env('SHIELD_WEBHOOK_SECRET') },
        notify: async (event) => {
          // Anything else, such as PagerDuty.
        },
      },
      rules: {
        newLocation: { alert: ['slack'] },
        patternedReads: { threshold: 200 },
        secretProbing: { extraFields: ['taxNumber'], ignoreRoutes: ['GET /api/legacy-search'] },
      },
    },
  },
});
```

- `alert` is `true`, `false`, or a list of channels. It never changes what a rule blocks. That is `action`: set it to `'none'` to stop a rule from blocking.
- Levels are `info`, `warning` and `urgent`. `minLevel` sets the lowest one a channel gets. New admins, tokens and webhooks are `info`. [Levels of every rule](https://strapi-community.github.io/plugin-shield/reference/rules)
- Email uses your project's email provider.
- The first event is sent at once. Repeats are summed up every 15 minutes.
- Alerts never contain passwords, tokens, or the values someone searched for.
- Every event is also one line of JSON in the server log, starting with `shield event`.

**Checking webhook signatures.** With a `secret`, each request has the headers `x-shield-timestamp` and `x-shield-signature`. The signature is `sha256=` followed by the HMAC-SHA256 of `<timestamp>.<body>`. Refuse old timestamps.

## 🔧 Settings

Environment variables win over the file. An invalid setting stops startup and names the setting. A `SHIELD_` variable that does not exist is named in a warning.

| Variable                                                                           | File                     |                                                                                     |
| ---------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------- |
| `SHIELD_MODE`                                                                      | `mode`                   | `protect` (default) or `observe`                                                    |
| `SHIELD_LOCKDOWN`                                                                  | `lockdown.enabled`       | `true` or `false`                                                                   |
| `SHIELD_LOCKDOWN_ADMINS`                                                           | `lockdown.admins`        | Emails, separated by commas                                                         |
|                                                                                    | `lockdown.allowRoutes`   | Such as `POST /api/hook`, or `POST /api/hooks/*`                                    |
| `SHIELD_RELEASE`                                                                   | `release`                | Email of the admin to restore                                                       |
| `SHIELD_EMAIL_TO`                                                                  | `alerts.email.to`        | Emails, separated by commas                                                         |
| `SHIELD_SLACK_URL`, `SHIELD_DISCORD_URL`, `SHIELD_TEAMS_URL`, `SHIELD_WEBHOOK_URL` | `alerts.<channel>.url`   |                                                                                     |
| `SHIELD_WEBHOOK_SECRET`                                                            | `alerts.webhook.secret`  |                                                                                     |
|                                                                                    | `rules.<rule>.…`         | [All settings](https://strapi-community.github.io/plugin-shield/reference/settings) |
| `SHIELD_RULE_<RULE>_ALERT`                                                         | `rules.<rule>.alert`     | `SHIELD_RULE_BULK_READ_ALERT=false`                                                 |
| `SHIELD_RULE_<RULE>_ACTION`                                                        | `rules.<rule>.action`    | The rule's own action, or `none`                                                    |
| `SHIELD_RULE_<RULE>_THRESHOLD`                                                     | `rules.<rule>.threshold` | For rules that count                                                                |

## 💡 Good to know

- **The admin panel does not show it.** Shield has no page, and leaves itself out of the lists of installed plugins, so that someone who breaks in is unlikely to notice it. It does set a cookie, `strapi_admin_browser`, so it can be found. You see it in your code and in the log line at startup.
- **Addresses in alerts can be forged** unless your proxy settings are right. See `server.proxy` in the Strapi documentation. Nothing is blocked by address.
- **Several servers** share logins, attacks and restored accounts through the database within 10 seconds. Other counts are kept by each server.
- **GraphQL requests that are too large to check** (over 10,000 tokens, 50 operations, or 10 requests in a batch) are refused. If your own site sends such requests, make them smaller. Adding the endpoint to `rules.secretProbing.ignoreRoutes` also works, but turns off the whole check for password and token fields there.
- **The users of your site** can come from Users & Permissions. The End Users plugin, which is still [in development](https://github.com/strapi/strapi/pull/28503), is covered by the same rules.
- **When a rule breaks,** the request goes through and the error is logged. Only lockdown refuses when in doubt.

## 🤝 Contributing

Ideas, false alarms and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

> [!CAUTION]
> Found a way around Shield? Please [report it privately](https://github.com/strapi-community/plugin-shield/security/advisories/new), not in an issue or a pull request. See the [security policy](.github/SECURITY.md).

## 📄 License

[MIT](LICENSE)
