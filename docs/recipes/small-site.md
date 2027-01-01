# Small site

One server, a few editors, content that everyone may read. The defaults fit, so there is nothing to write in a file:

```bash
SHIELD_EMAIL_TO=you@example.com
SHIELD_LOCKDOWN_ADMINS=you@example.com
```

## Why this is enough

- **The biggest risk is a guessed admin password.** That is on by default.
- **Email is fine as the only channel**, as long as somebody reads it. Your project needs a working email provider.
- **The lockdown list does nothing yet.** It is there so that one variable is enough when you need it.

## If you are the only admin

There is nobody to restore your account if it is cut off. Make sure that you can change environment variables and read the server log without the admin panel. [Restoring](../guide/takeovers#restore-an-account) needs both.

A second Super Admin account with a strong password, kept in your password manager, is the easier way out.

## Contact forms

A form that saves to Strapi writes, so it stops during a lockdown. For most sites that is right. If yours has to go on:

```js
// config/plugins.js
module.exports = {
  shield: {
    config: {
      lockdown: { allowRoutes: ['POST /api/contact-messages'] },
    },
  },
};
```
