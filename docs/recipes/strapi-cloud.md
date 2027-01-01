# Strapi Cloud

Shield needs no extra service, so it runs on Strapi Cloud like on any server. Set everything with environment variables, in your project's settings:

```bash
SHIELD_SLACK_URL=https://hooks.slack.com/services/...
SHIELD_EMAIL_TO=you@example.com
SHIELD_LOCKDOWN_ADMINS=you@example.com
```

::: info
Shield is a community plugin. Strapi's support does not cover it, also on a paid plan.
:::

## What is different

- **A change of a variable needs a new deployment.** Count on a few minutes when you start a lockdown, and on the same again to end it.
- **The server log is in the dashboard.** You need it to [restore an account](../guide/takeovers#restore-an-account), so make sure that at least two people can open it.
- **Mail counts.** Alerts by email use the project's email provider, with its limits. Use a chat channel or a webhook for urgent alerts, so that a used-up limit does not silence them.

## When you need lockdown now

1. Set `SHIELD_LOCKDOWN` to `true`, and check `SHIELD_LOCKDOWN_ADMINS`.
2. Trigger a deployment.
3. Until it is live, deactivate the affected admins in the admin panel.
