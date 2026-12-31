# Compatibility and limits

## Works with

|                        |                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Strapi**             | 5.0.0 and later. Tested with every change on 5.0.0, 5.23.0, 5.24.0 and 5.68.0. Replayed attacks run on 5.68.0.                     |
| **Editions**           | Community and Enterprise                                                                                                           |
| **Databases**          | SQLite, PostgreSQL, MySQL                                                                                                          |
| **Users of your site** | Users & Permissions. The End Users plugin is covered too, and still [in development](https://github.com/strapi/strapi/pull/28503). |
| **APIs**               | REST and GraphQL                                                                                                                   |
| **Admin logins**       | Password, single sign-on, and two-factor login where Strapi has it                                                                 |

It has no runtime dependencies. For GraphQL, it uses the parser of your own GraphQL plugin, so both always understand a request in the same way.

## What it cannot do

- **Stop floods of traffic (DDoS).** That needs something in front of your server, such as a CDN.
- **Help once someone runs code on your server.** They can turn it off.
- **Replace updates.** Shield knows how attacks look, not every hole they go through.
- **See attacks that look normal.** Someone who logs in with a stolen password, from one address, at the first try, looks like an admin on a new computer. [`newLocation`](./rules#newlocation) tells you about it.
- **See what does not go through Strapi**, such as someone with access to your database, or who has your mail provider's password.

## Good to know

- Guessing and takeovers are only stopped when the panel and the server [have the same address](../recipes/separate-panel).
- When a full data import replaces the database, Shield writes its state back within 10 seconds.
- Strapi does not start if Shield cannot read its table at startup. It would otherwise forget who was cut off.
- `strapi_shield_state` stays in your database after you uninstall Shield. You can delete it then.
