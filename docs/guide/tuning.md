# Tuning

The limits are set so that an ordinary project does not notice Shield. Yours may be different. This is how to find out.

## Look at what fired

After a week in [observe mode](./getting-started#_2-watch-first), count the events in your server log:

```bash
grep -o 'shield event .*' strapi.log | sed 's/shield event //' \
  | jq -r '[.rule, .level, .route] | @tsv' | sort | uniq -c | sort -rn
```

```
    212 patternedReads   warning  GET /api/articles
      9 siteLoginGuessing warning POST /api/auth/local
      3 newAdmin         info     POST /admin/users
```

## Then decide

```mermaid
flowchart TD
  F[A rule fired] --> N{Was it normal<br>traffic?}
  N -->|No| K[Leave it.<br>This is what it is for.]
  N -->|Yes| B{Would the rule<br>have blocked it?}
  B -->|No, it only reports| T{Is it now<br>and then?}
  T -->|Yes| U[Raise the threshold]
  T -->|All the time| O[Turn off its alert]
  B -->|Yes| R{One route?}
  R -->|Yes| I[Except that route]
  R -->|No| S[Raise the threshold, or<br>as a last resort action: none]
```

## Common cases

### `patternedReads` fires on search

A search box that asks for results while people type looks like someone reading out a value one letter at a time. It is only reported, so nothing breaks. Raise the threshold above what your search does in 10 minutes, or turn the alert off:

```js
// config/plugins.js
module.exports = { shield: { config: { rules: { patternedReads: { threshold: 2000 } } } } };
```

### `secretProbing` refuses something real

It goes by the names of fields. If your own content has a public field called `password`, for a Wi-Fi password for example, renaming the field is the best way out. Otherwise, except the route:

```js
// config/plugins.js
module.exports = {
  shield: { config: { rules: { secretProbing: { ignoreRoutes: ['GET /api/locations'] } } } },
};
```

::: warning
On that route, Shield no longer checks for any password or token field. Strapi's own checks still apply.
:::

### `siteLoginGuessing` fires in a school or an office

Many people behind one address, some of whom mistype. It only reports, so raise the threshold:

```bash
SHIELD_RULE_SITE_LOGIN_GUESSING_THRESHOLD=50
```

### `bulkRead` fires on your own scripts

A script that exports all users is what the rule looks for. If it is yours, raise `records`:

```js
// config/plugins.js
module.exports = { shield: { config: { rules: { bulkRead: { records: 20000 } } } } };
```

## Turn off blocking for one rule

`action: 'none'` keeps the alert and stops the blocking. It is better than turning off Shield, and better than observe mode, which turns off all of it:

```bash
SHIELD_RULE_RESET_ABUSE_ACTION=none
```
