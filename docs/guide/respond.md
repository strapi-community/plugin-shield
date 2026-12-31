# You got an alert

Every alert says what to do next. This page is the longer version.

```mermaid
flowchart TD
  A([Alert]) --> U{Urgent?}
  U -->|No| T[Look at it today]
  U -->|Yes| W{Was it them?<br>Ask in person or by phone}
  W -->|Yes| F[Nothing is wrong]
  W -->|No, or no answer| C{Is the account<br>cut off?}
  C -->|Yes| I[Check what was changed]
  C -->|No| D[Deactivate it yourself] --> I
  I --> M{More than one<br>account, or unsure?}
  M -->|Yes| L[Lockdown]
  M -->|No| R[Restore the account]
```

Ask by phone or in person. If the account was taken over, its email may be too.

## A password is being guessed

`passwordGuessing`, `siteLoginGuessing`

- **An admin account:** Shield already refuses new browsers. Make sure the password is long and used nowhere else. If the guessing goes on for days, put a rate limit in front of Strapi.
- **Site users:** Shield only reports this, because blocking would let strangers lock your users out. A rate limit on the login route in your proxy or CDN is the right tool.

## An urgent alert, nothing cut off yet

`accountTakeover`, "someone has now logged in to it from a new browser"

1. Ask that admin whether it was them.
2. If not, or if you cannot reach them, deactivate the account in the admin panel. Don't wait for Shield: it only steps in at the first dangerous step.
3. Go on with the next section.

## An account was cut off

1. **Keep the server log.** Copy it somewhere safe, before it is rotated.
2. **Look for what they left behind**, in the time since the first alert:
   - New or changed API tokens, transfer tokens and webhooks
   - New admins, and roles with more rights than before
   - Single sign-on settings, and the roles and email templates of your site users
   - Changed content, especially text with links or scripts, and new uploads
3. **Change secrets that the account could see**, such as API tokens.
4. **[Restore the account](./takeovers#restore-an-account)** with a new password.
5. **Find out how they got the password.** Was it guessed, reused, or phished?

On the Enterprise edition, audit logs help a lot with step 2.

## Someone tries to read password or token fields

`secretProbing`

The request was refused, and Strapi itself refuses most of these too. But someone is looking for a weak spot:

1. Update Strapi and your plugins.
2. Look at the route in the alert. If it belongs to a plugin or to your own code, check that it validates and sanitizes its query.
3. Look at the other requests from around that time.

## Unusual reads

`patternedReads`, `bulkRead`

Is it a search box, or a script of your own? Then see [Tuning](./tuning). If not, check who may read that type: the Public role, or an API token that leaked.

## A data transfer you did not start

`dataTransfer`

A transfer can copy or replace everything. If it was not you:

1. Start a [lockdown](./lockdown) at once.
2. Delete all transfer tokens.
3. Turn off remote transfers with `transfer.remote.enabled: false` in `config/server`, if you do not use them.

## Someone ran code on your server

Shield cannot help from here, and you can no longer trust anything on that server, Shield included. Take it offline, restore a backup from before the attack on a clean server, and change every secret it had.
