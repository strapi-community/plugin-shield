# Lockdown

For when an attack is going on and you need time. Your public site stays up, almost everything else stops.

```bash
SHIELD_LOCKDOWN=true
SHIELD_LOCKDOWN_ADMINS=ana@example.com,bo@example.com
```

Restart Strapi. The log then says `lockdown: on`, and everyone who was logged in to the admin panel is logged out.

::: danger No list means nobody
Without `SHIELD_LOCKDOWN_ADMINS`, no admin gets in at all. That is on purpose: a typo must not open the door.
:::

It cannot be turned off from the admin panel, only where you set the variable. An attacker with an admin account cannot end it.

## What still works

|                                                                                                                             |     |
| --------------------------------------------------------------------------------------------------------------------------- | --- |
| Public pages, and reads with an API token                                                                                   | ✅  |
| Site users who log in with a password, and log out                                                                          | ✅  |
| The admin panel, for the admins on the list                                                                                 | ✅  |
| Routes you allowed                                                                                                          | ✅  |
| Anything that writes: content, uploads, sign-ups, password resets, GraphQL mutations, your own routes unless they are `GET` | ❌  |
| Social logins, magic links and emailed codes of site users, because they can create accounts                                | ❌  |
| Data transfers, new admins (also through single sign-on), admin API tokens, MCP                                             | ❌  |

```mermaid
flowchart TD
  R([Request]) --> W{On allowRoutes?}
  W -->|Yes| OK([Let through])
  W -->|No| N{Never allowed?<br>transfers, new admins, MCP}
  N -->|Yes| NO([403])
  N -->|No| A{Admin session?}
  A -->|Yes| L{On the list, and<br>logged in since<br>it started?}
  L -->|Yes| OK
  L -->|No| NO
  A -->|No| D{Only reads, or<br>logs in or out?}
  D -->|Yes| OK
  D -->|No| NO
```

While lockdown is on, Shield also blocks clear attacks, even if `mode` is `observe`.

## Requests that have to get through

Payment providers, order systems and form services send requests that write. Lockdown cannot know them, so list them **now**, not during an attack:

```js
// config/plugins.js
module.exports = {
  shield: {
    config: {
      lockdown: {
        allowRoutes: ['POST /api/payments/webhook', 'POST /api/orders/*'],
      },
    },
  },
};
```

`/*` stands for everything under a path. An allowed route skips all checks of the lockdown, so only list routes that check who is calling, by a signature for example.

## Rehearse it

Try it once on a staging server, and answer these:

- Who can change the environment variables, also at night?
- How long does a restart take?
- Does the site still work for visitors? Can they still pay?
- Can the admins on the list log in?

## Afterwards

Set `SHIELD_LOCKDOWN=false` and restart. Admins stay logged in. Before you do, go through [You got an alert](./respond).
