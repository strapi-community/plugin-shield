# Teams and agencies

Many admins, some of them freelancers, on laptops that change. The more people can get in, the more likely it is that one password is weak.

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      alerts: {
        slack: { url: env('SHIELD_SLACK_URL') },
        email: { to: ['it@example.com', 'lead@example.com'], minLevel: 'urgent' },
      },
      rules: {
        newAdmin: { alert: ['slack'] },
        newCredential: { alert: ['slack'] },
        newLocation: { alert: ['slack'] },
      },
    },
  },
});
```

## Why

- **`newLocation`** tells you when an admin logs in from a new browser. In a team it is a good habit: people see their own name in the channel, and speak up when it was not them. It is also the only sign when a password was stolen without any guessing.
- **`newAdmin` and `newCredential`** are rare on a normal day, and the first thing an attacker does. They have level `info`, so the email channel above, with `minLevel: 'urgent'`, would not get them even if `alert` named it.

## Single sign-on

On the Enterprise edition, logins with single sign-on count like others: the browser becomes known, and a login right after an attack is suspicious. Shield cannot see failed logins at your identity provider, only those at Strapi itself.

If everyone uses single sign-on, nobody needs a Strapi password. Guessing then has nothing to find.

## When someone leaves

Deactivate the account. Shield does not do this for you. Tokens they made keep working, so go through the list of API tokens too.

## New laptops

Someone with a new laptop can work right away, unless their account is being attacked at that moment. Then they wait until nobody has tried for 10 minutes. See [It really was me](../guide/takeovers#it-really-was-me).
