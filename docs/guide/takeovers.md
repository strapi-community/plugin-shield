# Takeovers

A stolen admin account is the worst thing that can happen to a Strapi project. This is how Shield tells it apart from an admin on a new laptop.

## Three signs

An account is cut off when all three come together:

1. **It was under attack** within the last 24 hours: 10 failed logins within 10 minutes, or more than 5 password resets within an hour.
2. **Someone then logged in from a new browser.**
3. **That login does something dangerous.** See [the list](#dangerous-steps).

```mermaid
stateDiagram-v2
  direction LR
  state "Normal" as N
  state "Under attack" as A
  state "Suspicious" as S
  state "Cut off" as C
  [*] --> N
  N --> A: 10 failed logins
  A --> N: 24 quiet hours
  A --> S: login from a new browser
  S --> N: 24 quiet hours
  S --> C: dangerous step
  C --> N: restored
```

| State                                                    | Browsers used before | New browsers                                                                 |
| -------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------- |
| **Under attack**, and until 10 quiet minutes have passed | Work as always       | Refused, even with the right password                                        |
| **Under attack**, after that                             | Work as always       | Can log in, which makes the account suspicious and sends an urgent alert     |
| **Suspicious**                                           | Work as always       | Can open the panel and write content. A dangerous step cuts the account off. |
| **Cut off**                                              | Refused              | Refused                                                                      |

A stranger can cause the first sign, by typing wrong passwords. They cannot cause the other two without the password. So nobody can get you cut off from the outside.

## Dangerous steps

What attackers do next, to stay in, let others in, or copy data:

- Creating or changing API tokens, transfer tokens or webhooks, or opening an existing API token, which can show its key
- Creating, changing or removing admins, or roles and their permissions
- Changing the account's own email or password
- Changing the settings of single sign-on, two-factor login, or of the users of your site
- Reading more than 200 records from lists in the panel within 10 minutes

## What cutting off means

All of this happens at once, and the request itself is refused:

- The account is deactivated, even if it is the last Super Admin.
- It is logged out everywhere.
- Its password no longer works, and open reset links are gone.
- API and transfer tokens it made in the last 24 hours are expired. They are not deleted, so you can look at them.

Content is never touched. If a step fails, because the database is busy for example, Shield tries again in the background and says so in the alert.

## It really was me

It happens: your account was attacked, and you happen to be on a new laptop. You get an urgent alert, and can write content as usual. For anything on the list above:

- use a browser you used before, or
- ask another Super Admin, or
- wait until 24 hours after the last attack.

With two-factor login for admins, on versions of Strapi that have it, you are not bothered at all. A login with a second factor proves that it is you.

## Restore an account

```mermaid
flowchart TD
  Q{Is there another<br>Super Admin?} -->|Yes| O[They activate the account<br>and set a new password]
  Q -->|No| V[Set SHIELD_RELEASE to the<br>email, and restart]
  V --> L[Open the link in the server log,<br>in the browser you will use]
  L --> P[Set a new password.<br>Remove the variable.]
```

```bash
SHIELD_RELEASE=ana@example.com
```

If the account has two-factor login, that stays on. When an attacker set it up, another Super Admin or your database has to remove it first.

The link works once, for an hour. It also goes to the account's email address, if your project can send email. To do it again for the same account, change the value by adding something after a `#`:

```bash
SHIELD_RELEASE=ana@example.com#2
```

::: danger The link gives access
Anyone who can read your server log within that hour can use it. If you think the attacker can, restart in [lockdown](./lockdown) first.
:::

Before you go back to work, go through [You got an alert](./respond#an-account-was-cut-off).

## Limits

- Someone who waits until 24 hours after the last attack is not cut off. The urgent alert has gone out by then, so act on it.
- Someone who has the password without guessing it, from a leak for example, does not make the account look attacked. Turn on alerts for [`newLocation`](../reference/rules#newlocation) to hear about every new browser.
- The panel and the server need the same address. See [Panel on another domain](../recipes/separate-panel).
