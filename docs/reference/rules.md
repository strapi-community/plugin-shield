# Rules

| Rule                                      | Does                    | Alert | Level   |
| ----------------------------------------- | ----------------------- | ----- | ------- |
| [`secretProbing`](#secretprobing)         | Blocks                  | on    | warning |
| [`passwordGuessing`](#passwordguessing)   | Blocks new browsers     | on    | warning |
| [`resetAbuse`](#resetabuse)               | Limits resets and links | on    | warning |
| [`accountTakeover`](#accounttakeover)     | Cuts the account off    | on    | urgent  |
| [`siteLoginGuessing`](#siteloginguessing) | Reports                 | on    | warning |
| [`patternedReads`](#patternedreads)       | Reports                 | on    | warning |
| [`bulkRead`](#bulkread)                   | Reports                 | on    | warning |
| [`dataTransfer`](#datatransfer)           | Reports                 | on    | warning |
| [`uploadBurst`](#uploadburst)             | Reports                 | on    | warning |
| [`newAdmin`](#newadmin)                   | Reports                 | on    | info    |
| [`newCredential`](#newcredential)         | Reports                 | on    | info    |
| [`newLocation`](#newlocation)             | Reports                 | off   | info    |
| [`signupBurst`](#signupburst)             | Reports                 | off   | warning |

Rules that only report do so because blocking could hit real people, or give a stranger a way to lock them out.

## `secretProbing`

**Fires when** a public REST or GraphQL query filters, sorts or selects by a password or token field.

**Does:** refuses the query with status 400, like Strapi does for a field it does not know.

The fields:

- `password`, `resetPasswordToken`, `registrationToken`, `confirmationToken`
- every field of type password in your own types
- `accessKey` and `encryptedKey`, unless one of your types has a field of that name
- with the End Users plugin: `accessToken`, `refreshToken`, `idToken` and `backupCodes`, with the same exception
- your own [`extraFields`](./settings#settings-of-single-rules)

A **value** that looks like one of these is fine: `filters[title][$eq]=password` is an ordinary search.

GraphQL requests that are too large to check are refused too: more than 10,000 tokens, 50 operations, or 10 requests in a batch.

## `passwordGuessing`

**Fires at** 10 failed logins to one admin account within 10 minutes, from any addresses together.

**Does:** refuses logins from new browsers, even with the right password, until there has been no attempt for 10 minutes. The answer is Strapi's ordinary one for a wrong password. Browsers that were used before are never affected.

It counts for accounts that exist. Attempts on made-up emails are part of [`siteLoginGuessing`](#siteloginguessing).

## `siteLoginGuessing`

**Fires at** 10 failed logins to one account of a site user, or when one address failed to log in to 10 different accounts, within 10 minutes. The second also counts failed admin logins.

**Does:** reports. See [Members and shops](../recipes/members) for why, and for what to do.

## `resetAbuse`

**Fires at**

- more than 5 password resets, login links or codes for one account within an hour, or
- 5 invalid reset or registration links from one address within 10 minutes.

**Does:** from then on, one email goes out every 10 minutes. For password resets the answer does not change. Login links are refused with status 429. Codes to type in, and invalid links, are only reported.

An admin who asks from a browser they used before is not counted.

## `accountTakeover`

**Fires when** someone logs in to an attacked admin account from a new browser, and again when that login does something dangerous.

**Does:** the first is only reported. At the second, the account is cut off. [Takeovers](../guide/takeovers) has all of it.

## `patternedReads`

**Fires at** 50 different text values that were tested on the same field of the same route within 10 minutes, with a filter that matches parts, such as `$startsWith`, `$contains` or `$gt`.

This is how a hidden value is read out one character at a time. It is also how a busy search box looks, so it only reports. Numbers, dates, times and exact filters do not count.

## `bulkRead`

**Fires at**

- more than 1,000 site users read by one caller within an hour, through REST or GraphQL, or
- 1,000 records, or 20 different pages of one list, read by an admin in the panel within 10 minutes.

A caller is an API token, a logged-in user, or an address when there is neither.

## `dataTransfer`

**Fires when** someone opens a remote data transfer. With a transfer token, it can copy or replace the whole project.

## `newAdmin`

**Fires when** an admin is created through a request, or when the roles of an admin or the permissions of a role change.

## `newCredential`

**Fires when** an API token, a transfer token or a webhook is created or changed through a request. Strapi's own notes, such as when a token was last used, do not count.

## `newLocation`

**Fires when** an admin logs in from a browser that account was not used in before. Off by default. Worth turning on for [teams](../recipes/teams).

## `uploadBurst`

**Fires at** 50 upload requests by one caller within 10 minutes. One request can hold several files.

## `signupBurst`

**Fires at** 20 sign-ups to your site within 10 minutes. Off by default, because a good day looks the same.
