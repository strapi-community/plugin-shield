# How it works

Shield is a middleware that sits right in front of Strapi's router. It sees every request, before Strapi acts on it and after.

```mermaid
flowchart LR
  R([Request]) --> S[Strapi's and your<br>middlewares] --> B{Shield:<br>before}
  B -->|clear attack| X([Refused, with<br>Strapi's own error])
  B -->|anything else| A[Router, login,<br>controllers] --> C[Shield:<br>after]
  C --> P([Answer])
  B -.-> E[(Counters<br>and events)]
  C -.-> E
  E -.-> N([Alerts])
```

- **Before:** the rules that block. Is this a query on a password field? Is someone guessing a password? Is this account cut off?
- **After:** the rules that count. Did the login fail? How many records did that answer hold?

Alerts are sent in the background. A slow or broken channel does not hold up a request.

## What it never does

|                               |                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Block an address**          | Addresses can be forged, change all the time, and are shared by whole offices.                                           |
| **Log secrets**               | Events hold no passwords, tokens, request bodies or searched values.                                                     |
| **Slow down normal requests** | A visitor's request costs no database query. Counting happens in memory.                                                 |
| **Take your site down**       | When a rule breaks, the request goes through and the error is logged once a minute. Only lockdown refuses when in doubt. |
| **Call home**                 | It only contacts the channels you set up.                                                                                |

## Recognising a browser

Guessing and takeovers are about one question: is this someone who has used the account before? Shield answers it with a signed cookie that an admin's browser gets at login.

- It says nothing about the account, and is useless without its password.
- It is tied to one account, and lasts up to a year.
- A new password makes the account forget all its browsers, except the one it was changed in.
- In the first week after you install Shield, the browser of an admin who is already logged in is remembered too, unless the account is under attack. Otherwise everyone would count as new.

This only works when the admin panel and the server have the same address: protocol, domain and port. If yours do not, see [Panel on another domain](../recipes/separate-panel).

## Where it keeps things

| What                                         | Where                             | For how long                                                                               |
| -------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------ |
| Counters, such as failed logins and reads    | Memory of each server             | 10 minutes to an hour                                                                      |
| Accounts under attack, suspicious or cut off | Table `strapi_shield_state`       | Until a day after the last attack. That an account was cut off stays until it is restored. |
| Failed admin logins                          | The same table, for other servers | 10 minutes                                                                                 |
| Which tokens an admin made                   | The same table                    | A day                                                                                      |

The table is internal, like the one Strapi keeps its webhooks in. No admin screen shows it.

Memory has a hard limit. An attacker who sends millions of different values pushes out the oldest counters, and does not fill up your server.

## Staying out of sight

Shield has no page in the admin panel, and takes itself out of the lists of installed plugins that the panel can show. Refusals use Strapi's own errors.

This makes it harder to notice, not impossible: the cookie, for example, has a name of its own. Do not rely on it.
