# High security

Personal, medical or financial data, and people on call. You would rather have one alert too many.

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      lockdown: {
        admins: ['oncall@example.com', 'cto@example.com'],
        allowRoutes: ['POST /api/payments/webhook'],
      },
      alerts: {
        webhook: { url: env('SHIELD_WEBHOOK_URL'), secret: env('SHIELD_WEBHOOK_SECRET') },
        slack: { url: env('SHIELD_SLACK_URL') },
        email: { to: ['oncall@example.com'], minLevel: 'urgent' },
      },
      rules: {
        passwordGuessing: { threshold: 5 },
        siteLoginGuessing: { threshold: 5 },
        resetAbuse: { threshold: 3 },
        patternedReads: { threshold: 20 },
        bulkRead: { threshold: 10, records: 200 },
        newLocation: { alert: true },
        signupBurst: { alert: true },
        secretProbing: { extraFields: ['ssn', 'diagnosis', 'iban'] },
      },
    },
  },
});
```

## Why

- **The webhook** sends every event to your log system or SIEM, [signed](../reference/events#check-the-signature). A copy outside the server is the only one an attacker cannot delete.
- **Lower thresholds** mean earlier alerts, and more false ones. Do this only when somebody looks at them.
- **`passwordGuessing: 5`** also blocks earlier. Admins who mistype on a new device wait 10 minutes a bit more often. Known browsers are never affected.

## Shield is one layer

It is worth the most on top of these:

- [ ] Strapi and its plugins are updated within days
- [ ] Two-factor or single sign-on for every admin
- [ ] The admin panel can only be reached through a VPN
- [ ] A rate limit and a firewall in front of Strapi
- [ ] The Public role can read only what is public
- [ ] Remote data transfer is turned off
- [ ] Backups that Strapi's server cannot delete
- [ ] Somebody has [rehearsed a lockdown](../guide/lockdown#rehearse-it)
