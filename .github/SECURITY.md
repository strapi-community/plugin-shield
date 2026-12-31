# Security policy

## Supported versions

| Version        | Supported         |
| -------------- | ----------------- |
| Latest release | Yes               |
| Anything older | No, please update |

## Reporting a vulnerability

Report it privately on GitHub, not in a public issue or pull request:

**https://github.com/strapi-community/plugin-shield/security/advisories/new**

Only the maintainers see it. Please include the plugin and Strapi versions, your `shield` settings without secrets, and the requests involved, in order.

Shield is maintained by volunteers. You will get an answer in the advisory, and credit when a fix is published, unless you prefer not to.

## In scope

- Ways around a rule that blocks, or around lockdown.
- Ways for a stranger to lock out a real admin, or to get one cut off.
- Passwords, tokens or searched values that end up in logs, alerts or the database.
- Ways to crash or slow down Strapi through Shield.
- Ways to find out from the outside that Shield is installed.

## Out of scope

- Limits the [README](../README.md) describes.
- Projects that run in `observe` mode or with a rule turned off.
- Problems in Strapi itself. Report those to [Strapi](https://github.com/strapi/strapi/security/policy).
