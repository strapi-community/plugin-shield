# Members and shops

Visitors have accounts, through Users & Permissions, or the End Users plugin once it is released. Maybe they pay.

```mermaid
flowchart LR
  V([Members]) -->|log in, sign up| S[Strapi + Shield]
  P([Payment provider]) -->|webhook| S
  X([Attacker]) -->|stolen passwords from<br>other sites| S
  S -.->|warning| Y([You])
```

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      lockdown: { allowRoutes: ['POST /api/payments/webhook'] },
      alerts: {
        slack: { url: env('SHIELD_SLACK_URL') },
        email: { to: ['security@example.com'], minLevel: 'urgent' },
      },
      rules: {
        siteLoginGuessing: { threshold: 20 },
        signupBurst: { alert: true, threshold: 50 },
        bulkRead: { records: 500 },
        secretProbing: { extraFields: ['taxNumber', 'iban'] },
      },
    },
  },
});
```

## Why

- **`siteLoginGuessing`** tells you when passwords stolen elsewhere are tried on your site: one address that fails on many accounts. It only reports. If it blocked, anyone could lock your members out. **Put a rate limit on the login route in your proxy or CDN**, that is what stops this.
- **`signupBurst`** is off by default. Turn it on, and set it above your best day, or a newsletter will set it off.
- **`bulkRead`** watches the list of users. An alert at 500 is early enough to matter, and more than an ordinary page needs.
- **`extraFields`** are refused in public queries by name, like passwords. Use it for fields nobody should filter on, even if a permission is wrong one day.
- **`allowRoutes`** keeps payments going during a lockdown. The route has to check the provider's signature itself.

## Resets and login emails

More than 5 for one address within an hour, and Shield lets one through every 10 minutes. The answer to a password reset stays the same, so nobody can see that. Login links are refused with "too many requests" instead. Codes to type in are only reported: a few wrong tries use one up, so limiting new ones would help a stranger to keep a member out.

## During a lockdown

Members who have a password can log in and read. Signing up, social logins, resets and orders stop, except for the routes you allowed. Plan a message on your site for that.
